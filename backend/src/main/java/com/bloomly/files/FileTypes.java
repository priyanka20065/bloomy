package com.bloomly.files;
import java.util.Locale;
import java.util.Set;
/** Allowed content types per purpose and the magic-byte check for each. Shared by /api/files and /api/ai/transcribe. */
public final class FileTypes {
    private FileTypes() {}
    public static final long MAX_BYTES = 10L * 1024 * 1024;
    public static final long PARTNER_MAX_BYTES = 5L * 1024 * 1024;
    public static final Set<String> PURPOSES = Set.of("voice", "note", "vault", "partner");
    public static final Set<String> PARTNER_IMAGES = Set.of("image/jpeg", "image/png", "image/webp");
    public static final Set<String> AUDIO = Set.of("audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/aac");
    public static final Set<String> DOCS = Set.of("image/jpeg", "image/png", "image/webp", "application/pdf");
    /** Lower-case media type without parameters ("audio/webm;codecs=opus" becomes "audio/webm"). */
    public static String normalize(String contentType) {
        if (contentType == null) return "";
        int i = contentType.indexOf(';');
        return (i < 0 ? contentType : contentType.substring(0, i)).trim().toLowerCase(Locale.ROOT);
    }
    public static boolean allowed(String purpose, String type) {
        if ("partner".equals(purpose)) return PARTNER_IMAGES.contains(type) || AUDIO.contains(type);
        return "voice".equals(purpose) ? AUDIO.contains(type) : DOCS.contains(type);
    }
    /** Largest accepted upload for a purpose. */
    public static long maxBytes(String purpose) {
        return "partner".equals(purpose) ? PARTNER_MAX_BYTES : MAX_BYTES;
    }
    public static boolean matchesMagic(byte[] b, String type) {
        return switch (type) {
            case "audio/webm" -> at(b, 0, 0x1A, 0x45, 0xDF, 0xA3);
            case "audio/ogg" -> at(b, 0, 'O', 'g', 'g', 'S');
            case "audio/mp4" -> at(b, 4, 'f', 't', 'y', 'p');
            case "audio/mpeg" -> at(b, 0, 'I', 'D', '3') || (b.length >= 2 && (b[0] & 0xFF) == 0xFF && ((b[1] & 0xFF) == 0xFB || (b[1] & 0xFF) == 0xF3 || (b[1] & 0xFF) == 0xF2));
            case "audio/wav", "audio/x-wav" -> at(b, 0, 'R', 'I', 'F', 'F') && at(b, 8, 'W', 'A', 'V', 'E');
            case "audio/aac" -> b.length >= 2 && (b[0] & 0xFF) == 0xFF && ((b[1] & 0xFF) == 0xF1 || (b[1] & 0xFF) == 0xF9);
            case "image/jpeg" -> at(b, 0, 0xFF, 0xD8, 0xFF);
            case "image/png" -> at(b, 0, 0x89, 'P', 'N', 'G');
            case "image/webp" -> at(b, 0, 'R', 'I', 'F', 'F') && at(b, 8, 'W', 'E', 'B', 'P');
            case "application/pdf" -> at(b, 0, '%', 'P', 'D', 'F');
            default -> false;
        };
    }
    private static boolean at(byte[] b, int off, int... expected) {
        if (b.length < off + expected.length) return false;
        for (int i = 0; i < expected.length; i++) if ((b[off + i] & 0xFF) != expected[i]) return false;
        return true;
    }
}
