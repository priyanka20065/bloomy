package com.bloomly.files;

/** Cloudflare R2 connection settings. R2 is used only when endpoint, bucket and both keys are set. */
public record R2Settings(String endpoint, String bucket, String accessKeyId, String secretAccessKey, String region) {
    public R2Settings {
        endpoint = blankToEmpty(endpoint);
        bucket = blankToEmpty(bucket);
        accessKeyId = blankToEmpty(accessKeyId);
        secretAccessKey = blankToEmpty(secretAccessKey);
        region = blankToEmpty(region).isEmpty() ? "auto" : region.trim();
    }

    public boolean enabled() {
        return !endpoint.isEmpty() && !bucket.isEmpty() && !accessKeyId.isEmpty() && !secretAccessKey.isEmpty();
    }

    private static String blankToEmpty(String s) {
        return s == null ? "" : s.trim();
    }

    /** Never prints the keys. */
    @Override
    public String toString() {
        return "R2Settings[bucket=" + bucket + ", region=" + region + ", enabled=" + enabled() + "]";
    }
}
