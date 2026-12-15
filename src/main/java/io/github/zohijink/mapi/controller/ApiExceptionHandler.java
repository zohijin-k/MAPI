package io.github.zohijink.mapi.controller;

import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice
public class ApiExceptionHandler {
    public record Error(String code, String message) {}

    @ExceptionHandler(org.springframework.dao.OptimisticLockingFailureException.class)
    ResponseEntity<Error> conflict() {
        return ResponseEntity.status(409).body(new Error("CONFLICT", "Reload and try again"));
    }

    @ExceptionHandler(io.github.zohijink.mapi.service.ExecutionService.SaveFailed.class)
    ResponseEntity<Error> saveFailed() {
        return ResponseEntity.internalServerError().body(new Error("EXECUTION_SAVE_FAILED",
                "Execution attempted. Check history before retrying."));
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<Error> unexpected(Exception e) {
        if (e instanceof org.springframework.web.ErrorResponse error) {
            return ResponseEntity.status(error.getStatusCode()).body(new Error("HTTP_ERROR", "Check request"));
        }
        return ResponseEntity.internalServerError().body(new Error("INTERNAL_ERROR", "Request failed"));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Error> rejected(ResponseStatusException e) {
        return ResponseEntity.status(e.getStatusCode()).body(new Error("REQUEST_REJECTED", e.getReason()));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<Error> invalidField(MethodArgumentNotValidException e) {
        var error = e.getBindingResult().getFieldError();
        String field = error == null ? "request" : error.getField();
        return ResponseEntity.badRequest().body(new Error("INVALID_FIELD", "Invalid " + field));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    ResponseEntity<Error> invalidRequest() {
        return ResponseEntity.badRequest().body(new Error("INVALID_REQUEST", "Check JSON, path and parameters"));
    }
}
