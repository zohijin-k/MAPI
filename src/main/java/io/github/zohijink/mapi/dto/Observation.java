package io.github.zohijink.mapi.dto;

import io.github.zohijink.mapi.analysis.ResponseAnalyzer.Shape;
import java.util.Map;

public record Observation(Map<String, String> requestHeaders, Map<String, String> responseHeaders,
                          int bytesRead, boolean bodyComplete, Shape shape, String format,
                          String apiName, String target, String requestUrl, ProviderReport report) {
    public Observation(Map<String, String> requestHeaders, Map<String, String> responseHeaders,
                       int bytesRead, boolean bodyComplete, Shape shape, String format,
                       String apiName, String target, String requestUrl) {
        this(requestHeaders, responseHeaders, bytesRead, bodyComplete, shape, format, apiName, target, requestUrl, null);
    }
}
