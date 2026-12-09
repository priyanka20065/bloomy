package com.bloomly.domain;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
public interface AttachmentRepository extends JpaRepository<Attachment, UUID> {
    List<AttachmentMeta> findByUserIdOrderByCreatedAtDesc(UUID userId);
    List<AttachmentMeta> findByUserIdAndPurposeOrderByCreatedAtDesc(UUID userId, String purpose);
    Optional<AttachmentMeta> findMetaByIdAndUserId(UUID id, UUID userId);
    Optional<Attachment> findByIdAndUserId(UUID id, UUID userId);
    @Query("select coalesce(sum(a.sizeBytes), 0) from Attachment a where a.userId = :userId")
    long totalBytes(@Param("userId") UUID userId);
    @Modifying
    @Query("delete from Attachment a where a.id = :id and a.userId = :userId")
    int deleteOwned(@Param("id") UUID id, @Param("userId") UUID userId);
    Optional<AttachmentMeta> findMetaById(UUID id);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from Attachment a where a.id in (select m.attachmentId from PartnerMessage m where m.linkId = :linkId and m.attachmentId is not null)")
    void deleteAllOfLinkMessages(@Param("linkId") UUID linkId);

    @Query("select a.storageKey from Attachment a where a.id = :id and a.userId = :userId and a.storageKey is not null")
    Optional<String> findStorageKey(@Param("id") UUID id, @Param("userId") UUID userId);

    @Query("select a.storageKey from Attachment a where a.storageKey is not null and a.id in (select m.attachmentId from PartnerMessage m where m.linkId = :linkId and m.attachmentId is not null)")
    List<String> findStorageKeysOfLinkMessages(@Param("linkId") UUID linkId);

    @Query("select a.storageKey from Attachment a where a.userId = :userId and a.storageKey is not null")
    List<String> findStorageKeysByUser(@Param("userId") UUID userId);

    /** Ids (not rows, so no blobs are loaded) of rows whose bytes are still in the database, oldest first. */
    @Query("select a.id from Attachment a where a.storageKey is null and a.data is not null order by a.createdAt")
    List<UUID> findUnmigratedIds(org.springframework.data.domain.Pageable page);

    @Modifying
    @Query("delete from Attachment a where a.userId = :userId")
    void deleteAllByUser(@Param("userId") UUID userId);
}
