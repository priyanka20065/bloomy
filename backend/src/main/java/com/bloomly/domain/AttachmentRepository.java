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

    @Modifying
    @Query("delete from Attachment a where a.userId = :userId")
    void deleteAllByUser(@Param("userId") UUID userId);
}
