package com.yingguang.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;

/* 手机这边给 MiniServer 提供：局域网地址、APK 里的网页文件 */
public class AndroidHost implements MiniServer.Host {

    private final Context ctx;

    public AndroidHost(Context c) {
        this.ctx = c.getApplicationContext();
    }

    @Override
    public String lanIp() {
        String wifi = null, any = null;
        try {
            ConnectivityManager cm =
                    (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return "";
            for (Network n : cm.getAllNetworks()) {
                LinkProperties lp = cm.getLinkProperties(n);
                if (lp == null) continue;
                String ifn = lp.getInterfaceName();
                for (LinkAddress la : lp.getLinkAddresses()) {
                    InetAddress a = la.getAddress();
                    if (!(a instanceof Inet4Address)) continue;
                    if (a.isLoopbackAddress() || a.isLinkLocalAddress()) continue;
                    String ip = a.getHostAddress();
                    if (ifn != null && ifn.startsWith("wlan")) {
                        if (wifi == null) wifi = ip;
                    } else if (any == null) {
                        any = ip;
                    }
                }
            }
        } catch (Exception e) {
            return "";
        }
        if (wifi != null) return wifi;
        if (any != null) return any;
        return "";
    }

    @Override
    public byte[] asset(String path) {
        InputStream in = null;
        try {
            in = ctx.getAssets().open(path);
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] tmp = new byte[8192];
            int n;
            while ((n = in.read(tmp)) > 0) buf.write(tmp, 0, n);
            return buf.toByteArray();
        } catch (Exception e) {
            return null;
        } finally {
            try {
                if (in != null) in.close();
            } catch (Exception ignore) {
            }
        }
    }
}
