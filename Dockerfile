FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY build/libs/mapi.jar /app/mapi.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java","-jar","/app/mapi.jar"]
