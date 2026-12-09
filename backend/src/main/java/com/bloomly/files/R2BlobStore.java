package com.bloomly.files;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/**
 * Cloudflare R2 (S3 API) over the JDK HttpClient, path-style: {@code {endpoint}/{bucket}/{key}}, signed with
 * SigV4 (service s3). Each call is tried at most twice: the second try happens after an I/O error or a 5xx.
 * Errors carry only the operation, host and status. Keys, bytes and signatures are never logged or put in messages.
 */
public class R2BlobStore implements FileBlobStore {
    static final Duration READ_TIMEOUT = Duration.ofSeconds(30);
    static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(10);
    private static final String EMPTY_SHA256 = SigV4.sha256Hex(new byte[0]);

    private final HttpClient client;
    private final Clock clock;
    private final String base;
    private final String host;
    private final String bucketPath;
    private final String accessKeyId;
    private final String secret;
    private final String region;

    public R2BlobStore(R2Settings settings, HttpClient client, Clock clock) {
        this.client = client;
        this.clock = clock;
        String endpoint = settings.endpoint().replaceAll("/+$", "");
        URI uri;
        try {
            uri = URI.create(endpoint);
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("R2_ENDPOINT is not a valid URL");
        }
        if (uri.getHost() == null || uri.getScheme() == null || !(uri.getScheme().equals("https") || uri.getScheme().equals("http"))) {
            throw new IllegalStateException("R2_ENDPOINT must be an http(s) URL such as https://<accountid>.r2.cloudflarestorage.com");
        }
        this.base = endpoint;
        this.host = uri.getPort() == -1 ? uri.getHost() : uri.getHost() + ":" + uri.getPort();
        this.bucketPath = "/" + SigV4.uriEncode(settings.bucket(), true);
        this.accessKeyId = settings.accessKeyId();
        this.secret = settings.secretAccessKey();
        this.region = settings.region();
    }

    /** The client used by the Spring configuration: 10 s connect timeout, no redirects. */
    public static HttpClient defaultClient() {
        return HttpClient.newBuilder().connectTimeout(CONNECT_TIMEOUT).build();
    }

    @Override
    public boolean external() {
        return true;
    }

    @Override
    public void put(String key, byte[] bytes) throws IOException {
        HttpResponse<byte[]> r = execute("PUT", key, bytes);
        if (r.statusCode() / 100 != 2) throw failure("PUT", r.statusCode());
    }

    @Override
    public Optional<byte[]> get(String key) throws IOException {
        HttpResponse<byte[]> r = execute("GET", key, null);
        if (r.statusCode() == 404) return Optional.empty();
        if (r.statusCode() / 100 != 2) throw failure("GET", r.statusCode());
        return Optional.of(r.body());
    }

    @Override
    public void delete(String key) throws IOException {
        HttpResponse<byte[]> r = execute("DELETE", key, null);
        if (r.statusCode() / 100 != 2 && r.statusCode() != 404) throw failure("DELETE", r.statusCode());
    }

    private HttpResponse<byte[]> execute(String method, String key, byte[] body) throws IOException {
        String path = bucketPath + "/" + SigV4.uriEncode(key, false);
        URI uri = URI.create(base + path);
        String payloadHash = body == null ? EMPTY_SHA256 : SigV4.sha256Hex(body);
        IOException last = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            Instant now = clock.instant();
            Map<String, String> headers = new LinkedHashMap<>();
            headers.put("host", host);
            headers.put("x-amz-content-sha256", payloadHash);
            headers.put("x-amz-date", SigV4.amzDate(now));
            SigV4.Result signed = SigV4.sign(method, path, "", headers, payloadHash, accessKeyId, secret, region, "s3", now);
            HttpRequest request = HttpRequest.newBuilder(uri)
                    .method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofByteArray(body))
                    .header("x-amz-content-sha256", payloadHash)
                    .header("x-amz-date", headers.get("x-amz-date"))
                    .header("Authorization", signed.authorization())
                    .timeout(READ_TIMEOUT)
                    .build();
            try {
                HttpResponse<byte[]> response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
                if (response.statusCode() >= 500 && attempt == 0) {
                    last = failure(method, response.statusCode());
                    continue;
                }
                return response;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new BlobStoreException("R2 " + method + " interrupted (host " + host + ")");
            } catch (IOException e) {
                last = new BlobStoreException("R2 " + method + " I/O error " + e.getClass().getSimpleName() + " (host " + host + ")");
            }
        }
        throw last;
    }

    private BlobStoreException failure(String method, int status) {
        return new BlobStoreException("R2 " + method + " failed (host " + host + ", status " + status + ")");
    }
}
