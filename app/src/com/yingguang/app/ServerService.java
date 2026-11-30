package com.yingguang.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

/*
 * 让萤光的房间一直开着：前台服务 + 一条通知。
 * 有了它就不用 Termux —— 点一下，房间就在这台手机上。
 */
public class ServerService extends Service {

    public static final String CH = "yg-server";
    public static final int NOTIF_ID = 8088;

    private static volatile boolean alive = false;

    private MiniServer srv;

    public static boolean running() {
        return alive;
    }

    public static void start(Context c) {
        try {
            c.startService(new Intent(c, ServerService.class));
        } catch (Exception ignore) {
            /* 系统不让起就算了，网页那边会显示没开 */
        }
    }

    public static void stop(Context c) {
        try {
            c.stopService(new Intent(c, ServerService.class));
        } catch (Exception ignore) {
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        alive = true;

        /* API 26 起通知必须有 channel。android.jar 是 23 的，
           所以只能反射建 —— 编译期看不见那个类。 */
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                Class<?> nc = Class.forName("android.app.NotificationChannel");
                Object ch = nc.getConstructor(String.class, CharSequence.class, int.class)
                        .newInstance(CH, "萤光", 2);
                NotificationManager nm =
                        (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                nm.getClass().getMethod("createNotificationChannel", nc).invoke(nm, ch);
            } catch (Exception ignore) {
            }
        }

        Notification.Builder nb = new Notification.Builder(this)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("萤光的房间开着")
                .setContentText("同一个 wifi 的人填这个地址就能进来")
                .setOngoing(true);
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                nb.getClass().getMethod("setChannelId", String.class).invoke(nb, CH);
            } catch (Exception ignore) {
            }
        }

        try {
            startForeground(NOTIF_ID, nb.build());
        } catch (Exception ignore) {
            /* 起不了前台也继续，服务本身还能跑一阵 */
        }

        srv = new MiniServer(new AndroidHost(this));
        if (!srv.start()) {
            alive = false;
            stopSelf();
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        alive = false;
        if (srv != null) srv.stop();
        srv = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
