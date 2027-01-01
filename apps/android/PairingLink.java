package io.pighub.console;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.net.URI;
import java.util.Locale;

/** Checks QR payloads before any network request, without exposing the one-time secret. */
final class PairingLink {
    static String site(String address) {
        try {
            URI uri = URI.create(address);
            int port = uri.getPort();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                uri.getRawUserInfo() != null || port == 0 || port > 65535) return null;
            return "https://" + uri.getHost().toLowerCase(Locale.ROOT) +
                (port == -1 || port == 443 ? "" : ":" + port);
        } catch (IllegalArgumentException | NullPointerException invalid) {
            return null;
        }
    }

    static String kind(String address) {
        if (site(address) == null || address.length() > 4096) return null;
        URI uri = URI.create(address);
        if (uri.getRawQuery() != null) return null;
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if (host.equals("localhost") || host.startsWith("127.") || host.equals("[::1]")) return null;
        String path = uri.getRawPath();
        String token = uri.getRawFragment();
        if (path.equals("/_pi-roam/sign-in/link/") && validToken(token)) return "device";
        String invite = "/_pi-roam/invite/";
        if (path.equals(invite) && validToken(token)) return "invite";
        if (path.startsWith(invite) && token == null && validToken(path.substring(invite.length()))) return "invite";
        return null;
    }

    static String decodeFrame(QRCodeReader reader, byte[] data, int width, int height) {
        if (data == null || data.length < width * height) return null;
        try {
            return reader.decode(new BinaryBitmap(new HybridBinarizer(
                new PlanarYUVLuminanceSource(data, width, height, 0, 0, width, height, false)))).getText();
        } catch (ReaderException notFound) {
            return null;
        } finally {
            reader.reset();
        }
    }

    private static boolean validToken(String token) {
        return token != null && token.matches("[A-Za-z0-9_~-]+\\.[A-Za-z0-9_~-]+");
    }
}
