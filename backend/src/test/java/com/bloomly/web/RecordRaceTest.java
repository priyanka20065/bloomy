package com.bloomly.web;

import com.bloomly.domain.Rec;
import com.bloomly.domain.RecRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Simulates losing the unique (userId, clientId) race: the insert fails, the winner's record is returned. */
class RecordRaceTest {
    private final UUID uid = UUID.randomUUID();
    private final UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(uid, null);

    @Test
    void createReturnsExistingRecordWhenInsertLosesRace() {
        RecRepository repo = mock(RecRepository.class);
        Rec winner = new Rec();
        winner.setUserId(uid);
        winner.setType("water");
        winner.setClientId("c1");
        when(repo.findByUserIdAndClientId(uid, "c1")).thenReturn(Optional.empty(), Optional.of(winner));
        when(repo.saveAndFlush(any())).thenThrow(new DataIntegrityViolationException("dup"));
        CareIntegrity careIntegrity = mock(CareIntegrity.class);
        RecordController c = new RecordController(repo, new ObjectMapper(), careIntegrity);

        Dto.RecordView v = c.create(auth, "water", null, new Dto.RecordIn("c1", null, Map.of("ml", 1)));
        assertEquals(winner.getId(), v.id());
    }

    @Test
    void createRethrowsWhenNoClientIdOrNothingToReread() {
        RecRepository repo = mock(RecRepository.class);
        when(repo.saveAndFlush(any())).thenThrow(new DataIntegrityViolationException("other"));
        when(repo.findByUserIdAndClientId(any(), any())).thenReturn(Optional.empty());
        CareIntegrity careIntegrity = mock(CareIntegrity.class);
        RecordController c = new RecordController(repo, new ObjectMapper(), careIntegrity);
        assertThrows(DataIntegrityViolationException.class,
                () -> c.create(auth, "water", null, new Dto.RecordIn(null, null, Map.of("ml", 1))));
        assertThrows(DataIntegrityViolationException.class,
                () -> c.create(auth, "water", null, new Dto.RecordIn("c2", null, Map.of("ml", 1))));
    }
}
