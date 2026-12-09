package com.bloomly.files;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** SigV4 against the worked examples in the AWS S3 documentation ("Signature Calculations for the Authorization Header"). */
class SigV4Test {
    static final String ACCESS = "AKIAIOSFODNN7EXAMPLE";
    static final String SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
    static final Instant TIME = Instant.parse("2013-05-24T00:00:00Z");
    static final String EMPTY_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    @Test
    void getObjectExample() {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Host", "examplebucket.s3.amazonaws.com");
        headers.put("Range", "bytes=0-9");
        headers.put("x-amz-content-sha256", EMPTY_HASH);
        headers.put("x-amz-date", "20130524T000000Z");
        SigV4.Result r = SigV4.sign("GET", "/test.txt", "", headers, EMPTY_HASH, ACCESS, SECRET, "us-east-1", "s3", TIME);

        assertEquals("GET\n/test.txt\n\nhost:examplebucket.s3.amazonaws.com\nrange:bytes=0-9\n"
                + "x-amz-content-sha256:" + EMPTY_HASH + "\nx-amz-date:20130524T000000Z\n\n"
                + "host;range;x-amz-content-sha256;x-amz-date\n" + EMPTY_HASH, r.canonicalRequest());
        assertEquals("AWS4-HMAC-SHA256\n20130524T000000Z\n20130524/us-east-1/s3/aws4_request\n"
                + "7344ae5b7ee6c3e7e6b0fe0640412a37625d1fbfff95c48bbb2dc43964946972", r.stringToSign());
        assertEquals("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41", r.signature());
        assertEquals("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,"
                + "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,"
                + "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41", r.authorization());
    }

    @Test
    void putObjectExampleWithEncodedKeyAndSignedPayload() {
        byte[] body = "Welcome to Amazon S3.".getBytes(StandardCharsets.UTF_8);
        String hash = SigV4.sha256Hex(body);
        assertEquals("44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072", hash);
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("date", "Fri, 24 May 2013 00:00:00 GMT");
        headers.put("host", "examplebucket.s3.amazonaws.com");
        headers.put("x-amz-content-sha256", hash);
        headers.put("x-amz-date", "20130524T000000Z");
        headers.put("x-amz-storage-class", "REDUCED_REDUNDANCY");
        String uri = "/" + SigV4.uriEncode("test$file.text", false);
        assertEquals("/test%24file.text", uri);
        SigV4.Result r = SigV4.sign("PUT", uri, "", headers, hash, ACCESS, SECRET, "us-east-1", "s3", TIME);

        assertEquals("98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd", r.signature());
    }

    @Test
    void uriEncodeFollowsS3Rules() {
        assertEquals("files/a%20b/c%2Bd~-_.", SigV4.uriEncode("files/a b/c+d~-_.", false));
        assertEquals("a%2Fb", SigV4.uriEncode("a/b", true));
        assertEquals("%C3%A9", SigV4.uriEncode("\u00e9", false));
    }
}
