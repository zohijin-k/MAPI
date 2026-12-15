package io.github.zohijink.mapi;

import org.testcontainers.postgresql.PostgreSQLContainer;

final class TestDatabase {
    static final PostgreSQLContainer DB = new PostgreSQLContainer("postgres:17-alpine");

    static {
        DB.withPassword(java.util.UUID.randomUUID().toString());
        DB.withCreateContainerCmdModifier(cmd -> cmd.getHostConfig().withPortBindings(
                new com.github.dockerjava.api.model.PortBinding(
                        com.github.dockerjava.api.model.Ports.Binding.bindIp("127.0.0.1"),
                        com.github.dockerjava.api.model.ExposedPort.tcp(5432))));
        DB.start();
    }

    private TestDatabase() {}
}
