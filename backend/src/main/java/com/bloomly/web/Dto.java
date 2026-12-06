package com.bloomly.web;

import com.bloomly.domain.AppUser;
import com.bloomly.domain.Rec;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class Dto {
    private Dto() {}

    public record RegisterRequest(
            @NotBlank @Size(max = 80) String name,
            @NotBlank @Email @Size(max = 200) String email,
            @NotBlank @Size(min = 8, max = 100) String password) {}

    public record LoginRequest(@NotBlank String email, @NotBlank String password) {}

    public record UserView(UUID id, String email, String name, Map<String, Object> profile) {
        public static UserView of(AppUser u) {
            return new UserView(u.getId(), u.getEmail(), u.getName(), u.getProfile());
        }
    }

    public record AuthResponse(String token, UserView user) {}

    public record ProfileUpdate(@Size(max = 80) String name, Map<String, Object> profile) {}

    public record RecordIn(
            @Size(max = 96) String clientId,
            LocalDate date,
            Map<String, Object> data) {}

    public record RecordView(UUID id, String type, String clientId, LocalDate date,
                             Map<String, Object> data, Instant createdAt, Instant updatedAt) {
        public static RecordView of(Rec r) {
            return new RecordView(r.getId(), r.getType(), r.getClientId(), r.getRecordDate(),
                    r.getData(), r.getCreatedAt(), r.getUpdatedAt());
        }
    }

    public record SyncItem(@NotBlank String type, @Size(max = 96) String clientId,
                           LocalDate date, Map<String, Object> data) {}

    /**
     * Each item is validated, so a field error is reported as e.g. {@code items[0].clientId}.
     * The batch is capped at 100 items; a larger list fails validation (naming {@code items})
     * before any record is written. A missing list is still accepted and syncs nothing.
     */
    public record SyncRequest(@Size(max = 100) List<@Valid SyncItem> items) {}

    public record SyncResponse(List<RecordView> records) {}
}
