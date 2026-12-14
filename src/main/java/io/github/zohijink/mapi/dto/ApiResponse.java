package io.github.zohijink.mapi.dto;

import io.github.zohijink.mapi.entity.ApiDefinition;

public record ApiResponse(long id, String name, String method, String target, String description,
                          String documentationUrl, Parameters parameters) {
    public static ApiResponse from(ApiDefinition api) {
        return new ApiResponse(api.getId(), api.getName(), api.getMethod(), api.getTarget(),
                api.getDescription(), api.getDocumentationUrl(), api.parameters());
    }
}
