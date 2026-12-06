package com.bloomly.ai;
/** Shared clean-up for provider transcripts. */
final class Transcripts {
    private Transcripts() {}
    static final int MAX_CHARS = 20000;
    /** Trim and clamp; a missing text field means the response was not understood. */
    static String clean(String text) {
        if (text == null) throw AiException.transcribeFailed();
        String t = text.trim();
        return t.length() > MAX_CHARS ? t.substring(0, MAX_CHARS) : t;
    }
}
