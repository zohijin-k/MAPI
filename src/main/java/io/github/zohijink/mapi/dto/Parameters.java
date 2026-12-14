package io.github.zohijink.mapi.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import java.util.StringJoiner;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

// Only these non-secret fields can be copied into the outgoing URL.
public record Parameters(@Min(1) @Max(10000) Integer pageNo,
                         @Min(1) @Max(100) Integer numOfRows,
                         @Pattern(regexp = "json|xml") String type) {
    public static final Parameters EMPTY = new Parameters(null, null, null);

    public Parameters override(Parameters input) {
        if (input == null) return this;
        if ((pageNo == null && input.pageNo != null) || (numOfRows == null && input.numOfRows != null)
                || (type == null && input.type != null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Undefined parameter");
        }
        return new Parameters(input.pageNo == null ? pageNo : input.pageNo,
                input.numOfRows == null ? numOfRows : input.numOfRows,
                input.type == null ? type : input.type);
    }

    public String query() {
        var query = new StringJoiner("&", "?", "").setEmptyValue("");
        if (pageNo != null) query.add("pageNo=" + pageNo);
        if (numOfRows != null) query.add("numOfRows=" + numOfRows);
        if (type != null) query.add("_type=" + type);
        return query.toString();
    }
}
