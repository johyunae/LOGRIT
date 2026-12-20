package com.logrit.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;

final class ContactActions {
    private ContactActions() {}

    static String open(Activity activity, String action, String number) {
        switch (action) {
            case "dial":
            case "sms":
                if (!number.matches("\\+?[0-9]{3,15}")) return "invalid";
                Intent intent = "dial".equals(action)
                        ? new Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null))
                        : new Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", number, null));
                return start(activity, intent) ? "ok" : "missing";
            case "whatsapp":
                if (!number.matches("[1-9][0-9]{7,14}")) return "invalid";
                Uri chat = Uri.parse("https://wa.me/" + number);
                return start(activity, new Intent(Intent.ACTION_VIEW, chat).setPackage("com.whatsapp"))
                        || start(activity, new Intent(Intent.ACTION_VIEW, chat).setPackage("com.whatsapp.w4b"))
                        ? "ok" : "missing";
            case "kakao":
                return openApp(activity, "com.kakao.talk");
            case "line":
                return openApp(activity, "jp.naver.line.android");
            default:
                return "invalid";
        }
    }

    private static String openApp(Activity activity, String packageName) {
        Intent launcher = activity.getPackageManager().getLaunchIntentForPackage(packageName);
        return launcher != null && start(activity, launcher) ? "ok" : "missing";
    }

    private static boolean start(Activity activity, Intent intent) {
        try {
            activity.startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }
}
