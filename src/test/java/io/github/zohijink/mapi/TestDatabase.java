package io.github.zohijink.mapi;

import org.testcontainers.postgresql.PostgreSQLContainer;

final class TestDatabase {
    static final PostgreSQLContainer DB = new PostgreSQLContainer("postgres:17-alpine");

    static {
        DB.start();
    }

    private TestDatabase() {}
}
