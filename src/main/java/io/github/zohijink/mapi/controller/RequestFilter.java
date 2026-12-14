package io.github.zohijink.mapi.controller;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
public class RequestFilter extends OncePerRequestFilter {
    private static final Logger LOG = LoggerFactory.getLogger(RequestFilter.class);

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String id = UUID.randomUUID().toString();
        response.setHeader("X-Request-Id", id);
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
        response.setHeader("Cache-Control", "no-store");
        String host = request.getHeader("Host");
        String origin = request.getHeader("Origin");
        try {
            if (host == null || !host.matches("(127\\.0\\.0\\.1|localhost|\\[::1\\])(:[0-9]{1,5})?")
                    || (origin != null && !origin.equals("http://" + host))
                    || (request.getRequestURI().startsWith("/api/") && "cross-site".equals(request.getHeader("Sec-Fetch-Site")))) {
                response.setStatus(403);
                response.setContentType("application/json");
                response.getWriter().write("{\"code\":\"LOCAL_ONLY\",\"message\":\"Local requests only\"}");
                return;
            }
            chain.doFilter(request, response);
        } finally {
            if (request.getRequestURI().startsWith("/api/")) {
                LOG.info("{\"event\":\"request\",\"requestId\":\"{}\",\"status\":{}}", id, response.getStatus());
            }
        }
    }
}
