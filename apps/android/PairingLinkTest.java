package io.pighub.console;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.qrcode.QRCodeReader;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.common.BitMatrix;

/** Pure JVM edge cases independently of the camera or Android SDK. */
public final class PairingLinkTest {
    private static void check(boolean expected, boolean value) {
        if (expected != value) throw new AssertionError("Unexpected QR validation");
    }

    public static void main(String[] args) throws Exception {
        check(true, "device".equals(PairingLink.kind("https://pi.home.arpa:8443/_pi-roam/sign-in/link/#person.secret")));
        check(true, "invite".equals(PairingLink.kind("https://pi.home.arpa/_pi-roam/invite/#id.secret")));
        check(true, "invite".equals(PairingLink.kind("https://pi.home.arpa/_pi-roam/invite/id.secret")));
        for (String invalid : new String[] {
            "http://pi.home.arpa/_pi-roam/sign-in/link/#person.secret",
            "https://user:password@pi.home.arpa/_pi-roam/sign-in/link/#person.secret",
            "https://pi.home.arpa/not-a-link#person.secret",
            "https://pi.home.arpa/_pi-roam/sign-in/owner/#person.secret",
            "https://pi.home.arpa/_pi-roam/sign-in/link/#",
            "https://pi.home.arpa/_pi-roam/sign-in/link/?redirect=evil#person.secret",
            "https://127.0.0.1/_pi-roam/sign-in/link/#person.secret",
            "javascript:alert(1)", "", "https://pi.home.arpa:70000/"
        }) check(true, PairingLink.kind(invalid) == null);
        String expected = "https://pi.home.arpa/_pi-roam/sign-in/link/#person.secret";
        BitMatrix qr = new QRCodeWriter().encode(expected, BarcodeFormat.QR_CODE, 320, 320);
        byte[] frame = new byte[320 * 320];
        for (int y = 0; y < 320; y++) for (int x = 0; x < 320; x++)
            frame[y * 320 + x] = (byte) (qr.get(x, y) ? 0 : 255);
        check(true, expected.equals(PairingLink.decodeFrame(new QRCodeReader(), frame, 320, 320)));
        check(true, PairingLink.decodeFrame(new QRCodeReader(), new byte[320 * 320], 320, 320) == null);
        System.out.println("Pairing payload and QR round-trip checks passed.");
    }
}
