package io.github.zohijink.mapi.entity;

import jakarta.persistence.*;
import io.github.zohijink.mapi.dto.Parameters;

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

    @Column(length = 400)
    private String description;
    @Column(length = 512)
    private String documentationUrl;
    private Integer pageNo;
    private Integer numOfRows;
    @Column(length = 4)
    private String responseType;
    private boolean deleted;
    @Version
    private long version;

    public ApiDefinition() {}

    public void configure(String name, String method, String target, String description,
                          String documentationUrl, Parameters parameters) {
        this.name = name;
        this.method = method;
        this.target = target;
        this.description = description;
        this.documentationUrl = documentationUrl;
        this.pageNo = parameters.pageNo();
        this.numOfRows = parameters.numOfRows();
        this.responseType = parameters.type();
    }

    public void archive() { deleted = true; }
    public String getDescription() { return description; }
    public String getDocumentationUrl() { return documentationUrl; }
    public Parameters parameters() { return new Parameters(pageNo, numOfRows, responseType); }
    public Long getId() { return id; }
    public String getName() { return name; }
    public String getMethod() { return method; }
    public String getTarget() { return target; }
}
