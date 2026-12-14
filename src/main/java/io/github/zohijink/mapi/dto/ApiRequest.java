package io.github.zohijink.mapi.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record ApiRequest(
        @NotBlank @Size(max = 100) @Pattern(regexp = "[^\\p{Cc}\\p{Cs}]+") String name,
        @NotBlank @Pattern(regexp = "GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS") String method,
        @Pattern(regexp = "[a-z][a-z0-9-]{0,39}") String target,
        @Size(max = 400) @Pattern(regexp = "[^\\p{Cc}\\p{Cs}]*") String description,
        @Size(max = 512) String documentationUrl,
        @Valid Parameters parameters) {
    public ApiRequest {
        if (parameters == null) parameters = Parameters.EMPTY;
    }
}
