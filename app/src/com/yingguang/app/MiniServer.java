package com.yingguang.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/*
 * 萤光服务端（Java 版）。
 * 跟 assets/yg/server.js 是同一套接口——网页前端不用改。
 * 目的：这台手机点一下就能开房，不用 Termux、不用 nodejs。
 * 房间全在内存里，服务一停就没了（跟原来一样）。
 */
public class MiniServer {

    public static final int PORT = 8088;
    public static final int DISCO_PORT = 8089;
    public static final String HELLO = "YINGGUANG?";

    private static volatile MiniServer cur;

    public static MiniServer get() {
        return cur;
    }

    public static boolean running() {
        return cur != null;
    }

    /* 手机那边提供的东西（局域网地址、APK 里的文件），
       抽出来是为了能在电脑上直接跑测试，不用真机。 */
    public interface Host {
        String lanIp();

        byte[] asset(String path);
    }

    private final Host host;
    private final int port;
    private volatile boolean go = true;

    private ServerSocket ss;
    private DatagramSocket discoSock;

    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final ScheduledExecutorService timer = Executors.newScheduledThreadPool(2);

    private final Map<String, Room> rooms = new LinkedHashMap<String, Room>();

    /* ---------------- 数据结构 ---------------- */

    static class Member {
        String id;
        String name;
        String ip = "";
        boolean ai = false;
        boolean host = false;
        boolean away = false;
        long ts = System.currentTimeMillis();

        Member(String id, String name) {
            this.id = id;
            this.name = name;
        }
    }

    static class Msg {
        int seq;
        String name = "";
        String text = "";
        boolean system = false;
        long ts = System.currentTimeMillis();
    }

    static class Pend {
        String token;
        String name;
        String ip = "";
        String result = "";
        long ts = System.currentTimeMillis();
    }

    static class Out {
        final OutputStream stream;

        Out(OutputStream o) {
            this.stream = o;
        }
    }

    static class Room {
        String code;
        String name = "";
        int seq = 0;
        final Map<String, Member> members = new LinkedHashMap<String, Member>();
        final Set<Out> sse = new HashSet<Out>();
        final LinkedList<Msg> messages = new LinkedList<Msg>();
        final Map<String, Pend> pending = new LinkedHashMap<String, Pend>();
        final Set<String> muted = new HashSet<String>();
        JSONObject settings;
        boolean hostKeep = false;
        long hostLeftAt = 0;
        boolean disbanding = false;

        Room(String code) {
            this.code = code;
        }
    }

    /* ---------------- 起停 ---------------- */

    public MiniServer(Host h) {
        this(h, PORT);
    }

    public MiniServer(Host h, int p) {
        this.host = h;
        this.port = p;
    }

    public synchronized boolean start() {
        if (cur != null) return true;
        cur = this;
        try {
            ss = new ServerSocket();
            ss.setReuseAddress(true);
            ss.bind(new InetSocketAddress("0.0.0.0", port), 64);
        } catch (Exception e) {
            cur = null;
            return false;
        }
        Thread t = new Thread(new Runnable() {
            public void run() {
                acceptLoop();
            }
        });
        t.setDaemon(true);
        t.start();

        Thread d = new Thread(new Runnable() {
            public void run() {
                discoLoop();
            }
        });
        d.setDaemon(true);
        d.start();

        timer.scheduleWithFixedDelay(new Runnable() {
            public void run() {
                pruneAll();
            }
        }, 5, 5, TimeUnit.SECONDS);

        return true;
    }

    public synchronized void stop() {
        go = false;
        cur = null;
        try {
            if (ss != null) ss.close();
        } catch (Exception ignore) {
        }
        try {
            if (discoSock != null) discoSock.close();
        } catch (Exception ignore) {
        }
        ss = null;
        discoSock = null;
        synchronized (rooms) {
            for (Room r : new ArrayList<Room>(rooms.values())) {
                pushToRoom(r, jo("type", "sys", "text", "房主关掉了服务"));
            }
            rooms.clear();
        }
        pool.shutdownNow();
        timer.shutdownNow();
    }

    private void acceptLoop() {
        while (go) {
            Socket s = null;
            try {
                s = ss.accept();
            } catch (Exception e) {
                if (!go) break;
                try {
                    Thread.sleep(200);
                } catch (InterruptedException ignore) {
                }
                continue;
            }
            final Socket sock = s;
            pool.execute(new Runnable() {
                public void run() {
                    serve(sock);
                }
            });
        }
    }

    /* ---------------- HTTP ---------------- */

    private void serve(Socket sock) {
        OutputStream out = null;
        try {
            sock.setSoTimeout(20000);
            sock.setTcpNoDelay(true);
            InputStream in = sock.getInputStream();
            out = sock.getOutputStream();

            byte[] head = readHead(in);
            if (head == null) {
                close(sock);
                return;
            }
            String hs = new String(head, "UTF-8");
            String[] lines = hs.split("\r\n");
            String[] first = lines[0].split(" ");
            String method = first.length > 0 ? first[0] : "GET";
            String raw = first.length > 1 ? first[1] : "/";

            String pathname = raw;
            Map<String, String> q = new LinkedHashMap<String, String>();
            int qi = raw.indexOf('?');
            if (qi >= 0) {
                pathname = raw.substring(0, qi);
                for (String kv : raw.substring(qi + 1).split("&")) {
                    if (kv.length() == 0) continue;
                    int eq = kv.indexOf('=');
                    try {
                        if (eq < 0) q.put(URLDecoder.decode(kv, "UTF-8"), "");
                        else q.put(URLDecoder.decode(kv.substring(0, eq), "UTF-8"),
                                URLDecoder.decode(kv.substring(eq + 1), "UTF-8"));
                    } catch (Exception ignore) {
                    }
                }
            }
            try {
                pathname = URLDecoder.decode(pathname, "UTF-8");
            } catch (Exception ignore) {
            }

            int clen = 0;
            boolean chunked = false;
            for (int i = 1; i < lines.length; i++) {
                String ln = lines[i];
                int c = ln.indexOf(':');
                if (c < 0) continue;
                String k = ln.substring(0, c).trim().toLowerCase();
                String v = ln.substring(c + 1).trim();
                if (k.equals("content-length")) {
                    try {
                        clen = Integer.parseInt(v);
                    } catch (Exception ignore) {
                    }
                } else if (k.equals("transfer-encoding") && v.toLowerCase().contains("chunked")) {
                    chunked = true;
                }
            }
            String body = "";
            if (clen > 0) {
                if (clen > 1024 * 1024) clen = 1024 * 1024;
                byte[] b = new byte[clen];
                int got = 0;
                while (got < clen) {
                    int n = in.read(b, got, clen - got);
                    if (n < 0) break;
                    got += n;
                }
                body = new String(b, 0, got, "UTF-8");
            } else if (chunked) {
                body = readChunked(in);
            }

            String remote = sock.getInetAddress() == null
                    ? "127.0.0.1"
                    : sock.getInetAddress().getHostAddress();

            route(method, pathname, q, body, remote, sock, out);

        } catch (Exception e) {
            /* 连接里出岔子就当这条断了，不影响别人 */
        } finally {
            close(sock);
        }
    }

    private static void close(Socket s) {
        try {
            s.close();
        } catch (Exception ignore) {
        }
    }

    private byte[] readHead(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(1024);
        int c;
        while ((c = in.read()) != -1) {
            bos.write(c);
            int n = bos.size();
            if (n >= 4) {
                byte[] a = bos.toByteArray();
                if (a[n - 4] == '\r' && a[n - 3] == '\n' && a[n - 2] == '\r' && a[n - 1] == '\n') {
                    return a;
                }
            }
            if (n > 32768) return null;
        }
        return null;
    }

    private String readChunked(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder();
        while (true) {
            StringBuilder ln = new StringBuilder();
            int c;
            while ((c = in.read()) != -1) {
                if (c == '\n') break;
                if (c != '\r') ln.append((char) c);
            }
            if (c == -1) break;
            int size;
            try {
                size = Integer.parseInt(ln.toString().trim(), 16);
            } catch (Exception e) {
                break;
            }
            if (size <= 0) break;
            byte[] b = new byte[size];
            int got = 0;
            while (got < size) {
                int n = in.read(b, got, size - got);
                if (n < 0) break;
                got += n;
            }
            sb.append(new String(b, 0, got, "UTF-8"));
            in.read();
            in.read();
        }
        return sb.toString();
    }

    private void route(String method, String p, Map<String, String> q, String body,
                       String remote, Socket sock, OutputStream out) throws IOException {

        /* ---------- 谁是本机 ---------- */
        boolean self = isSelf(remote);

        if (p.equals("/api/code") && method.equals("GET")) {
            String ip = host.lanIp();
            sendJson(out, 200, jo("ok", true, "code", roomCodeFromIP(ip), "ip", ip.length() > 0 ? ip : "127.0.0.1"));
            return;
        }

        /* 开房间 */
        if (p.equals("/api/room") && method.equals("POST")) {
            String ip = host.lanIp();
            JSONObject b = parse(body);
            String useCode = b.optString("code", "");
            if (useCode.length() == 0) useCode = roomCodeFromIP(ip);
            if (useCode == null || useCode.length() == 0) {
                sendJson(out, 400, jo("ok", false, "error", "拿不到局域网地址，连不上别人"));
                return;
            }
            JSONObject st = b.optJSONObject("settings");
            Room r = createRoom(useCode, st);
            synchronized (r) {
                if (st != null) {
                    JSONObject merged = clampSettings(merge(r.settings, st));
                    r.settings = merged;
                }
                String nm = cleanName(b.optString("name", ""));
                if (nm.length() > 0) r.name = nm;
                syncHostAi(r);
                sendJson(out, 200, jo(
                        "ok", true,
                        "code", useCode,
                        "name", r.name,
                        "ip", ip.length() > 0 ? ip : "127.0.0.1",
                        "members", membersJson(r),
                        "settings", r.settings));
            }
            return;
        }

        /* AI 设置：这版只存着，不回话 */
        if (p.equals("/api/ai-config") && method.equals("GET")) {
            sendJson(out, 200, jo("ok", true, "cfg", jo("base", "", "key", "", "model", "")));
            return;
        }
        if (p.equals("/api/ai-config") && method.equals("POST")) {
            sendJson(out, 200, jo("ok", true));
            return;
        }
        if (p.equals("/api/ai-test") && method.equals("POST")) {
            sendJson(out, 200, jo("ok", false, "error", "这个版本还没接模型"));
            return;
        }

        /* 改房名 */
        if (p.equals("/api/rename") && method.equals("POST")) {
            JSONObject b = parse(body);
            Room r = getRoom(b.optString("code", ""));
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            synchronized (r) {
                r.name = cleanName(b.optString("name", ""));
                pushToRoom(r, jo("type", "room", "name", r.name));
                sendJson(out, 200, jo("ok", true, "name", r.name));
            }
            return;
        }

        /* 改自己名字 */
        if (p.equals("/api/rename-self") && method.equals("POST")) {
            JSONObject b = parse(body);
            Room r = getRoom(b.optString("code", ""));
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            synchronized (r) {
                Member m = r.members.get(b.optString("memberId", ""));
                String nm = cleanName(b.optString("name", ""));
                if (m != null && nm.length() > 0) {
                    m.name = nm;
                    addSystem(r, "改名成 " + nm);
                }
                pushToRoom(r, jo("type", "member"));
                sendJson(out, 200, jo("ok", true, "members", membersJson(r)));
            }
            return;
        }

        /* 拉一只 AI 进来（这版只进人，不回话） */
        if (p.equals("/api/invite-ai") && method.equals("POST")) {
            JSONObject b = parse(body);
            Room r = getRoom(b.optString("code", ""));
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            synchronized (r) {
                String nm = cleanName(b.optString("name", "AI"));
                if (nm.length() == 0) nm = "AI";
                String aiId = b.optString("aiId", "");
                if (aiId.length() == 0) aiId = "ai-" + rnd(6);
                if (r.members.containsKey(aiId)) {
                    sendJson(out, 200, jo("ok", true, "already", true, "members", membersJson(r)));
                    return;
                }
                if (r.settings.optInt("maxAi", 2) == 0) {
                    sendJson(out, 403, jo("ok", false, "error", "这间房不许 AI 进来"));
                    return;
                }
                int ais = 0;
                for (Member m : r.members.values()) if (m.ai) ais++;
                if (ais >= r.settings.optInt("maxAi", 2)) {
                    sendJson(out, 403, jo("ok", false, "error", "AI 满了，这间最多 " + r.settings.optInt("maxAi", 2) + " 个"));
                    return;
                }
                Member m = new Member(aiId, nm);
                m.ai = true;
                r.members.put(aiId, m);
                addSystem(r, nm + "（BOT）进来了");
                pushToRoom(r, jo("type", "member"));
                sendJson(out, 200, jo("ok", true, "id", aiId, "members", membersJson(r)));
            }
            return;
        }

        /* 禁言 */
        if (p.equals("/api/mute") && method.equals("POST")) {
            JSONObject b = parse(body);
            Room r = getRoom(b.optString("code", ""));
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            synchronized (r) {
                String mid = b.optString("memberId", "");
                if (b.optBoolean("on", false)) r.muted.add(mid);
                else r.muted.remove(mid);
                pushToRoom(r, jo("type", "member"));
                sendJson(out, 200, jo("ok", true, "members", membersJson(r)));
            }
            return;
        }

        /* 请出去 */
        if (p.equals("/api/kick") && method.equals("POST")) {
            JSONObject b = parse(body);
            Room r = getRoom(b.optString("code", ""));
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            synchronized (r) {
                String mid = b.optString("memberId", "");
                Member m = r.members.remove(mid);
                if (m != null) addSystem(r, m.name + " 被请出去了");
                pushToRoom(r, jo("type", "member"));
                sendJson(out, 200, jo("ok", true, "members", membersJson(r)));
            }
            return;
        }

        /* 房间开着没 */
        if (p.equals("/api/roominfo") && method.equals("GET")) {
            String code = q.containsKey("code") ? q.get("code") : "";
            Room r = getRoom(code);
            sendJson(out, 200, jo("ok", true, "exists", r != null,
                    "settings", r != null ? r.settings : defSettings()));
            return;
        }

        /* 进房间 */
        if (p.equals("/api/join") && method.equals("POST")) {
            JSONObject b = parse(body);
            String code = b.optString("code", "");
            String nm = b.optString("name", "");
            if (code.length() == 0 || nm.length() == 0) {
                sendJson(out, 400, jo("ok", false, "error", "缺房间码或名字"));
                return;
            }
            Room r = getRoom(code);
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间里没人了，看看码对不对"));
                return;
            }
            synchronized (r) {
                pruneMembers(r);
                int humans = 0;
                for (Member m : r.members.values()) if (!m.ai) humans++;
                int maxP = r.settings.optInt("maxPeople", 6);
                if (humans >= maxP) {
                    sendJson(out, 403, jo("ok", false, "error", "房间里满了，最多 " + maxP + " 个人"));
                    return;
                }
                if (!self && r.settings.optBoolean("review", true)) {
                    for (Map.Entry<String, Pend> e : new ArrayList<Map.Entry<String, Pend>>(r.pending.entrySet())) {
                        Pend pp = e.getValue();
                        if (pp.result.length() == 0 && pp.ip.equals(remote)) r.pending.remove(e.getKey());
                    }
                    String tk = rnd(16);
                    Pend pd = new Pend();
                    pd.token = tk;
                    pd.name = nm;
                    pd.ip = remote;
                    r.pending.put(tk, pd);
                    pushToRoom(r, jo("type", "pending", "token", tk, "name", nm));
                    sendJson(out, 202, jo("ok", false, "pending", true, "token", tk));
                    return;
                }
                sendJson(out, 200, doJoin(r, nm, remote, self));
            }
            return;
        }

        /* 客人问：房主点头了吗 */
        if (p.equals("/api/admit-state") && method.equals("GET")) {
            String code = q.containsKey("code") ? q.get("code") : "";
            String tk = q.containsKey("token") ? q.get("token") : "";
            Room r = getRoom(code);
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            synchronized (r) {
                Pend pd = r.pending.get(tk);
                if (pd == null) {
                    sendJson(out, 200, jo("ok", false, "error", "这条申请过期了，再敲一次门吧"));
                    return;
                }
                if (pd.result.equals("ok")) {
                    r.pending.remove(tk);
                    pruneMembers(r);
                    sendJson(out, 200, doJoin(r, pd.name, pd.ip, false));
                    return;
                }
                if (pd.result.equals("no")) {
                    r.pending.remove(tk);
                    sendJson(out, 200, jo("ok", false, "error", "房主没让你进"));
                    return;
                }
                if (System.currentTimeMillis() - pd.ts > 5 * 60 * 1000) {
                    r.pending.remove(tk);
                    sendJson(out, 200, jo("ok", false, "error", "等了太久没回音"));
                    return;
                }
                sendJson(out, 200, jo("ok", true, "waiting", true, "name", pd.name));
            }
            return;
        }

        /* 房主点头 / 摇头 */
        if (p.equals("/api/admit") && method.equals("POST")) {
            JSONObject b = parse(body);
            Room r = getRoom(b.optString("code", ""));
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            synchronized (r) {
                Pend pd = r.pending.get(b.optString("token", ""));
                if (pd == null) {
                    sendJson(out, 404, jo("ok", false, "error", "这条申请已经过期了"));
                    return;
                }
                pd.result = b.optBoolean("yes", false) ? "ok" : "no";
                sendJson(out, 200, jo("ok", true));
            }
            return;
        }

        /* 关房间 */
        if (p.equals("/api/disband") && method.equals("POST")) {
            String code = parse(body).optString("code", "");
            synchronized (rooms) {
                Room r = rooms.remove(code);
                if (r != null) {
                    pushToRoom(r, jo("type", "sys", "text", "房主走了，房间关了"));
                }
            }
            sendJson(out, 200, jo("ok", true));
            return;
        }

        /* 走人 */
        if (p.equals("/api/leave") && method.equals("POST")) {
            JSONObject b = parse(body);
            Room r = getRoom(b.optString("code", ""));
            String mid = b.optString("memberId", "");
            if (r != null && mid.length() > 0) {
                synchronized (r) {
                    Member m = r.members.remove(mid);
                    if (m != null) addSystem(r, m.name + " 走了");
                    if (m != null && m.host) {
                        r.hostKeep = true;
                        r.hostLeftAt = System.currentTimeMillis();
                    }
                    scheduleDisband(r);
                }
            }
            sendJson(out, 200, jo("ok", true));
            return;
        }

        /* 发消息 */
        if (p.equals("/api/send") && method.equals("POST")) {
            JSONObject b = parse(body);
            Room r = getRoom(b.optString("code", ""));
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            String t = b.optString("text", "").trim();
            if (t.length() == 0) {
                sendJson(out, 400, jo("ok", false, "error", "空的"));
                return;
            }
            if (t.length() > 2000) t = t.substring(0, 2000);
            synchronized (r) {
                Member who = r.members.get(b.optString("memberId", ""));
                String nm = b.optString("name", "");
                if (nm.length() == 0) nm = who != null ? who.name : "?";
                if (who != null && r.muted.contains(who.id)) {
                    sendJson(out, 403, jo("ok", false, "error", "你被房主禁言了"));
                    return;
                }
                Msg m = addMessage(r, nm, t);
                sendJson(out, 200, jo("ok", true, "seq", m.seq));
            }
            return;
        }

        /* 订阅（SSE） */
        if (p.equals("/api/stream") && method.equals("GET")) {
            String code = q.containsKey("code") ? q.get("code") : "";
            final Room r = getRoom(code);
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            String head = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: text/event-stream; charset=utf-8\r\n"
                    + "Cache-Control: no-cache, no-transform\r\n"
                    + "Connection: keep-alive\r\n"
                    + "X-Accel-Buffering: no\r\n\r\n";
            out.write(head.getBytes("UTF-8"));
            out.write(": hello\n\n".getBytes("UTF-8"));
            out.flush();

            final Out o = new Out(out);
            synchronized (r) {
                r.sse.add(o);
            }

            final String memberId = q.containsKey("memberId") ? q.get("memberId") : "";
            touch(r, memberId);

            /* 客户端断开时 read 会返回 -1；这个线程专门盯着它。
               正常 SSE 不会有数据过来，读超时不算断，接着等。 */
            final Socket s2 = sock;
            Thread watcher = new Thread(new Runnable() {
                public void run() {
                    try {
                        InputStream in = s2.getInputStream();
                        while (true) {
                            int c;
                            try {
                                c = in.read();
                            } catch (java.net.SocketTimeoutException te) {
                                continue;
                            } catch (Exception e) {
                                break;
                            }
                            if (c < 0) break;
                        }
                    } catch (Exception ignore) {
                    }
                    synchronized (r) {
                        r.sse.remove(o);
                    }
                }
            });
            watcher.setDaemon(true);
            watcher.start();

            try {
                while (go) {
                    Thread.sleep(10000);
                    synchronized (r) {
                        if (!r.sse.contains(o)) return;
                    }
                    out.write("data: {\"type\":\"ping\"}\n\n".getBytes("UTF-8"));
                    out.flush();
                    touch(r, memberId);
                }
            } catch (Exception ignore) {
                synchronized (r) {
                    r.sse.remove(o);
                }
            }
            return; /* 注意：这条连接不关（finally 里会关） */
        }

        /* 断线补消息 */
        if (p.equals("/api/since") && method.equals("GET")) {
            String code = q.containsKey("code") ? q.get("code") : "";
            int after = 0;
            try {
                after = Integer.parseInt(q.containsKey("after") ? q.get("after") : "0");
            } catch (Exception ignore) {
            }
            Room r = getRoom(code);
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            synchronized (r) {
                JSONArray arr = new JSONArray();
                for (Msg m : r.messages) if (m.seq > after) arr.put(msgJson(m));
                sendJson(out, 200, jo("ok", true, "seq", r.seq, "messages", arr));
            }
            return;
        }

        /* 状态 */
        if (p.equals("/api/state") && method.equals("GET")) {
            String code = q.containsKey("code") ? q.get("code") : "";
            Room r = getRoom(code);
            if (r == null) {
                sendJson(out, 404, jo("ok", false, "error", "房间没了"));
                return;
            }
            synchronized (r) {
                pruneMembers(r);
                JSONArray pend = new JSONArray();
                for (Pend pd : r.pending.values()) {
                    if (pd.result.length() != 0) continue;
                    pend.put(jo("token", pd.token, "name", pd.name, "ts", pd.ts));
                }
                int humans = 0, ais = 0;
                for (Member m : r.members.values()) {
                    if (m.ai) ais++;
                    else humans++;
                }
                sendJson(out, 200, jo(
                        "ok", true,
                        "name", r.name,
                        "seq", r.seq,
                        "members", membersJson(r),
                        "count", humans,
                        "aiCount", ais,
                        "pending", pend,
                        "settings", r.settings));
            }
            return;
        }

        /* 这台机器自己的 IP */
        if (p.equals("/api/whoami") && method.equals("GET")) {
            JSONArray ips = new JSONArray();
            String lan = host.lanIp();
            if (lan.length() > 0) ips.put(lan);
            sendJson(out, 200, jo("ok", true, "ips", ips, "hostname", "android"));
            return;
        }

        /* WebRTC 信令：先不做，给个空箱子，别让前端卡住 */
        if (p.equals("/api/sig")) {
            if (method.equals("POST")) {
                sendJson(out, 200, jo("ok", true));
            } else {
                sendJson(out, 200, jo("ok", true, "list", new JSONArray()));
            }
            return;
        }

        if (p.equals("/api/nearby") && method.equals("GET")) {
            sendJson(out, 200, jo("ok", true, "list", new JSONArray()));
            return;
        }

        if (p.startsWith("/api/")) {
            sendJson(out, 200, jo("ok", false, "error", "这个版本还没做这个功能"));
            return;
        }

        /* 静态文件：从 APK 的 assets/yg/public 里拿 */
        String file = p.equals("/") ? "/index.html" : p;
        if (file.startsWith("/")) file = file.substring(1);
        if (file.contains("..")) {
            sendText(out, 403, "forbidden");
            return;
        }
        try {
            byte[] data = host.asset("yg/public/" + file);
            if (data == null) {
                sendText(out, 404, "not found");
                return;
            }
            String type = mimeOf(file);
            String head = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: " + type + "\r\n"
                    + "Content-Length: " + data.length + "\r\n"
                    + "Cache-Control: no-store\r\n"
                    + "Connection: close\r\n\r\n";
            out.write(head.getBytes("UTF-8"));
            if (!method.equals("HEAD")) out.write(data);
            out.flush();
        } catch (Exception e) {
            sendText(out, 404, "not found");
        }
    }

    private static String mimeOf(String f) {
        String s = f.toLowerCase();
        if (s.endsWith(".html") || s.endsWith(".htm")) return "text/html; charset=utf-8";
        if (s.endsWith(".css")) return "text/css; charset=utf-8";
        if (s.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (s.endsWith(".json")) return "application/json; charset=utf-8";
        if (s.endsWith(".png")) return "image/png";
        if (s.endsWith(".svg")) return "image/svg+xml";
        if (s.endsWith(".jpg") || s.endsWith(".jpeg")) return "image/jpeg";
        if (s.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    /* ---------------- 响应工具 ---------------- */

    private static void sendJson(OutputStream out, int code, JSONObject o) throws IOException {
        byte[] b = o.toString().getBytes("UTF-8");
        String head = "HTTP/1.1 " + code + " " + reason(code) + "\r\n"
                + "Content-Type: application/json; charset=utf-8\r\n"
                + "Content-Length: " + b.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes("UTF-8"));
        out.write(b);
        out.flush();
    }

    private static void sendText(OutputStream out, int code, String text) throws IOException {
        byte[] b = text.getBytes("UTF-8");
        String head = "HTTP/1.1 " + code + " " + reason(code) + "\r\n"
                + "Content-Type: text/plain; charset=utf-8\r\n"
                + "Content-Length: " + b.length + "\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes("UTF-8"));
        out.write(b);
        out.flush();
    }

    private static String reason(int code) {
        switch (code) {
            case 200: return "OK";
            case 202: return "Accepted";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            default: return "Error";
        }
    }

    private static JSONObject jo(Object... kv) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i + 1 < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]);
        } catch (Exception ignore) {
        }
        return o;
    }

    private static JSONObject parse(String body) {
        try {
            if (body != null && body.trim().length() > 0) return new JSONObject(body);
        } catch (Exception ignore) {
        }
        return new JSONObject();
    }

    /* ---------------- 房间逻辑 ---------------- */

    private static JSONObject defSettings() {
        return jo("guestAi", true, "maxPeople", 6, "maxAi", 2,
                "review", true, "keepAfter", true, "backfill", true, "hostAiName", "");
    }

    private static JSONObject merge(JSONObject a, JSONObject b) {
        JSONObject o = new JSONObject();
        try {
            if (a != null) {
                java.util.Iterator<String> it = a.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    o.put(k, a.opt(k));
                }
            }
            if (b != null) {
                java.util.Iterator<String> it = b.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    o.put(k, b.opt(k));
                }
            }
        } catch (Exception ignore) {
        }
        return o;
    }

    private static JSONObject clampSettings(JSONObject st) {
        int maxPeople = 6, maxAi = 0;
        try {
            maxPeople = st.optInt("maxPeople", 6);
            if (maxPeople < 3) maxPeople = 3;
            if (maxPeople > 10) maxPeople = 10;
            maxAi = st.optInt("maxAi", 0);
            if (maxAi < 0) maxAi = 0;
            if (maxAi > 99) maxAi = 99;
        } catch (Exception ignore) {
        }
        String ai = st.optString("hostAiName", "");
        if (ai.length() > 12) ai = ai.substring(0, 12);
        return jo("guestAi", st.optBoolean("guestAi", true),
                "maxPeople", maxPeople,
                "maxAi", maxAi,
                "review", st.optBoolean("review", true),
                "keepAfter", st.optBoolean("keepAfter", true),
                "backfill", st.optBoolean("backfill", true),
                "hostAiName", ai);
    }

    private static String cleanName(String v) {
        if (v == null) return "";
        String s = v.replace("\r", " ").replace("\n", " ").replace("\t", " ").trim();
        return s.length() > 24 ? s.substring(0, 24) : s;
    }

    private Room getRoom(String code) {
        if (code == null) return null;
        synchronized (rooms) {
            return rooms.get(code);
        }
    }

    private Room createRoom(String code, JSONObject st) {
        synchronized (rooms) {
            Room r = rooms.get(code);
            if (r != null) return r;
            r = new Room(code);
            r.settings = clampSettings(merge(defSettings(), st));
            rooms.put(code, r);
            syncHostAi(r);
            return r;
        }
    }

    private void pruneAll() {
        List<Room> list;
        synchronized (rooms) {
            list = new ArrayList<Room>(rooms.values());
        }
        for (Room r : list) {
            synchronized (r) {
                pruneMembers(r);
            }
        }
    }

    private static void syncHostAi(Room r) {
        String nm = r.settings.optString("hostAiName", "").trim();
        Member cur2 = r.members.get("ai-host");
        if (nm.length() == 0) {
            if (cur2 != null) r.members.remove("ai-host");
            return;
        }
        if (cur2 != null) {
            cur2.name = nm;
            return;
        }
        Member m = new Member("ai-host", nm);
        m.ai = true;
        r.members.put("ai-host", m);
        addSystem(r, nm + "（BOT）进来了");
    }

    private void scheduleDisband(final Room r) {
        timer.schedule(new Runnable() {
            public void run() {
                synchronized (r) {
                    if (r.sse.size() > 0 || r.members.size() > 0) return;
                    if (r.hostKeep && System.currentTimeMillis() - r.hostLeftAt < 2 * 60 * 60 * 1000) {
                        scheduleDisband(r);
                        return;
                    }
                }
                synchronized (rooms) {
                    rooms.remove(r.code);
                }
            }
        }, 60, TimeUnit.SECONDS);
    }

    private static void pushToRoom(Room r, JSONObject msg) {
        String payload = "data: " + msg.toString() + "\n\n";
        byte[] b = payload.getBytes();
        List<Out> dead = new ArrayList<Out>();
        List<Out> all;
        synchronized (r) {
            all = new ArrayList<Out>(r.sse);
        }
        for (Out o : all) {
            try {
                o.stream.write(b);
                o.stream.flush();
            } catch (Exception e) {
                dead.add(o);
            }
        }
        if (!dead.isEmpty()) {
            synchronized (r) {
                r.sse.removeAll(dead);
            }
        }
    }

    private static Msg addMessage(Room r, String name, String text) {
        r.seq += 1;
        Msg m = new Msg();
        m.seq = r.seq;
        m.name = name;
        m.text = text;
        m.ts = System.currentTimeMillis();
        r.messages.addLast(m);
        while (r.messages.size() > 300) r.messages.removeFirst();
        pushToRoom(r, msgJson(m));
        return m;
    }

    private static void addSystem(Room r, String text) {
        r.seq += 1;
        Msg m = new Msg();
        m.seq = r.seq;
        m.text = text;
        m.system = true;
        m.ts = System.currentTimeMillis();
        r.messages.addLast(m);
        while (r.messages.size() > 300) r.messages.removeFirst();
        pushToRoom(r, msgJson(m));
    }

    private static JSONObject msgJson(Msg m) {
        if (m.system) return jo("seq", m.seq, "type", "system", "text", m.text, "ts", m.ts);
        return jo("seq", m.seq, "name", m.name, "text", m.text, "ts", m.ts);
    }

    private static JSONArray membersJson(Room r) {
        JSONArray arr = new JSONArray();
        for (Member m : r.members.values()) {
            arr.put(jo("id", m.id, "name", m.name, "away", m.away,
                    "ai", m.ai, "muted", r.muted.contains(m.id)));
        }
        return arr;
    }

    private JSONObject doJoin(Room r, String name, String ip, boolean isHost) {
        if (ip != null && ip.length() > 0) {
            for (Map.Entry<String, Member> e : new ArrayList<Map.Entry<String, Member>>(r.members.entrySet())) {
                Member m = e.getValue();
                if (m.ai) continue;
                if (m.host && !isHost) continue;
                if (ip.equals(m.ip)) r.members.remove(e.getKey());
            }
        }
        String id = rnd(12);
        Member m = new Member(id, name);
        m.ip = ip == null ? "" : ip;
        m.host = isHost;
        r.members.put(id, m);
        addSystem(r, name + " 进来了");
        JSONArray recent = new JSONArray();
        int from = Math.max(0, r.messages.size() - 10);
        for (int i = from; i < r.messages.size(); i++) recent.put(msgJson(r.messages.get(i)));
        return jo("ok", true, "memberId", id, "code", r.code, "name", r.name,
                "seq", r.seq, "settings", r.settings, "messages", recent,
                "members", membersJson(r), "host", isHost);
    }

    private static void pruneMembers(Room r) {
        long now = System.currentTimeMillis();
        for (Map.Entry<String, Member> e : new ArrayList<Map.Entry<String, Member>>(r.members.entrySet())) {
            Member m = e.getValue();
            if (m.ai) continue;
            long idle = now - m.ts;
            if (idle > 60000) {
                r.members.remove(e.getKey());
                addSystem(r, m.name + " 走了");
            } else if (idle > 45000) {
                if (!m.away) {
                    m.away = true;
                    addSystem(r, m.name + " 断线了，正在重连");
                }
            } else if (m.away) {
                m.away = false;
                addSystem(r, m.name + " 回来了");
            }
        }
    }

    private static void touch(Room r, String memberId) {
        if (memberId == null || memberId.length() == 0) return;
        synchronized (r) {
            Member m = r.members.get(memberId);
            if (m != null) m.ts = System.currentTimeMillis();
        }
    }

    private static String rnd(int n) {
        String abc = "abcdefghijklmnopqrstuvwxyz0123456789";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) sb.append(abc.charAt((int) (Math.random() * abc.length())));
        return sb.toString();
    }

    /* ---------------- 网络 ---------------- */

    private boolean isSelf(String remote) {
        if (remote == null) return true;
        if (remote.equals("127.0.0.1") || remote.equals("::1") || remote.equals("0:0:0:0:0:0:0:1")) return true;
        String self = host.lanIp();
        return self.length() > 0 && self.equals(remote);
    }

    static String roomCodeFromIP(String ip) {
        if (ip == null || ip.length() == 0) return "";
        String[] p = ip.split("\\.");
        if (p.length != 4) return "";
        return pad3(p[2]) + " " + pad3(p[3]);
    }

    private static String pad3(String v) {
        while (v.length() < 3) v = "0" + v;
        return v;
    }

    /* ---------------- 局域网发现 ---------------- */

    private void discoLoop() {
        try {
            discoSock = new DatagramSocket(null);
            discoSock.setReuseAddress(true);
            discoSock.bind(new InetSocketAddress(DISCO_PORT));
        } catch (Exception e) {
            discoSock = null;
            return;
        }
        byte[] buf = new byte[512];
        while (go) {
            try {
                DatagramPacket pk = new DatagramPacket(buf, buf.length);
                discoSock.receive(pk);
                String msg = new String(pk.getData(), 0, pk.getLength(), "UTF-8");
                if (!msg.startsWith(HELLO)) continue;
                String ip = host.lanIp();
                if (ip.length() == 0) continue;
                JSONArray arr = new JSONArray();
                synchronized (rooms) {
                    for (Room r : rooms.values()) {
                        if (r.members.size() > 0) {
                            arr.put(jo("code", r.code, "name", r.name, "n", r.members.size()));
                        }
                    }
                }
                JSONObject back = jo("ip", ip, "port", PORT,
                        "code", roomCodeFromIP(ip), "rooms", arr);
                byte[] b = back.toString().getBytes("UTF-8");
                discoSock.send(new DatagramPacket(b, b.length, pk.getAddress(), pk.getPort()));
            } catch (Exception e) {
                if (!go) break;
            }
        }
    }
}
