package io.github.zohijink.mapi.entity;

import jakarta.persistence.*;

@Entity
public class ApiDefinition {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    @Column(nullable = false, length = 100)
    private String name;
    @Column(nullable = false, length = 7)
    private String method;
    @Column(length = 40)
    private String target;

    protected ApiDefinition() {}

    public ApiDefinition(String name, String method, String target) {
        this.name = name;
        this.method = method;
        this.target = target;
    }

    public Long getId() { return id; }
    public String getName() { return name; }
    public String getMethod() { return method; }
    public String getTarget() { return target; }
}
