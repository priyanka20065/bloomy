package com.bloomly.web;

import com.bloomly.domain.PartnerInviteRepository;
import com.bloomly.domain.PartnerLink;
import com.bloomly.domain.PartnerLinkRepository;
import com.bloomly.domain.PartnerMessageRepository;
import com.bloomly.domain.PartnerShareRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/** Removes a user's invite and link together with both shares and all messages of that link. */
@Component
public class PartnerCleanup {
    private final PartnerInviteRepository invites;
    private final PartnerLinkRepository links;
    private final PartnerShareRepository shares;
    private final PartnerMessageRepository messages;
    private final com.bloomly.domain.AttachmentRepository attachments;

    public PartnerCleanup(PartnerInviteRepository invites, PartnerLinkRepository links,
                          PartnerShareRepository shares, PartnerMessageRepository messages,
                          com.bloomly.domain.AttachmentRepository attachments) {
        this.attachments = attachments;
        this.invites = invites;
        this.links = links;
        this.shares = shares;
        this.messages = messages;
    }

    /** @return true when a link existed. */
    @Transactional
    public boolean removeAllFor(UUID user) {
        invites.deleteAllByOwner(user);
        PartnerLink link = links.findByUser(user).orElse(null);
        if (link == null) return false;
        attachments.deleteAllOfLinkMessages(link.getId());
        messages.deleteAllByLink(link.getId());
        shares.deleteAllByLink(link.getId());
        links.delete(link);
        links.flush();
        return true;
    }
}
