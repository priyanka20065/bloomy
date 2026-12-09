package com.bloomly.web;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.UUID;

/**
 * The single place that enforces the Partner lock: every {@code /api/partner/**} request except the lock
 * endpoints must carry a live {@code X-Partner-Unlock} token that belongs to the signed-in user, otherwise 423.
 */
@Component
public class PartnerLockInterceptor implements HandlerInterceptor {
    private final PartnerLockService lock;

    public PartnerLockInterceptor(PartnerLockService lock) {
        this.lock = lock;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) return true;
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof UUID user)) {
            throw new PartnerLockException(org.springframework.http.HttpStatus.LOCKED, "partner_locked",
                    "Enter your Partner password to continue");
        }
        lock.requireUnlocked(user, request.getHeader(PartnerLockService.HEADER));
        return true;
    }

    @Configuration
    static class Registration implements WebMvcConfigurer {
        private final PartnerLockInterceptor interceptor;

        Registration(PartnerLockInterceptor interceptor) {
            this.interceptor = interceptor;
        }

        @Override
        public void addInterceptors(InterceptorRegistry registry) {
            registry.addInterceptor(interceptor)
                    .addPathPatterns("/api/partner", "/api/partner/**")
                    .excludePathPatterns(PartnerLockController.BASE, PartnerLockController.BASE + "/**");
        }
    }
}
