package com.bloomly.files;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;

/** Chooses where attachment bytes live: R2 when fully configured, otherwise the database. */
@Configuration
public class StorageConfig {
    private static final Logger log = LoggerFactory.getLogger(StorageConfig.class);

    @Bean
    public FileBlobStore fileBlobStore(
            @Value("${bloomly.files.r2.endpoint:}") String endpoint,
            @Value("${bloomly.files.r2.bucket:}") String bucket,
            @Value("${bloomly.files.r2.access-key-id:}") String accessKeyId,
            @Value("${bloomly.files.r2.secret-access-key:}") String secretAccessKey,
            @Value("${bloomly.files.r2.region:auto}") String region) {
        R2Settings settings = new R2Settings(endpoint, bucket, accessKeyId, secretAccessKey, region);
        if (!settings.enabled()) {
            log.info("File storage: database (R2 is not configured)");
            return new DatabaseBlobStore();
        }
        log.info("File storage: Cloudflare R2 (bucket {})", settings.bucket());
        return new R2BlobStore(settings, R2BlobStore.defaultClient(), Clock.systemUTC());
    }
}
