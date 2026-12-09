package com.bloomly.domain;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface PartnerMessageRepository extends JpaRepository<PartnerMessage, UUID> {
    List<PartnerMessage> findTop100ByLinkIdOrderByCreatedAtDesc(UUID linkId);

    List<PartnerMessage> findTop100ByLinkIdAndCreatedAtAfterOrderByCreatedAtDesc(UUID linkId, Instant after);

    long countByLinkId(UUID linkId);

    @Query("select count(m) from PartnerMessage m where m.linkId = :linkId and m.senderId <> :me and m.readAt is null")
    long countUnread(@Param("linkId") UUID linkId, @Param("me") UUID me);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("update PartnerMessage m set m.readAt = :now where m.linkId = :linkId and m.senderId <> :me and m.readAt is null")
    int markRead(@Param("linkId") UUID linkId, @Param("me") UUID me, @Param("now") Instant now);

    boolean existsByAttachmentId(UUID attachmentId);

    boolean existsByLinkIdAndAttachmentId(UUID linkId, UUID attachmentId);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from PartnerMessage m where m.linkId = :linkId")
    void deleteAllByLink(@Param("linkId") UUID linkId);
}
