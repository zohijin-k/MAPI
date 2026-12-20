package io.github.zohijink.mapi.client;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.apache.hc.client5.http.impl.InMemoryDnsResolver;

/** Validate a local policy file without starting Spring, a DB or an HTTP client. */
public final class CheckRoutes {
    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Specify one policy file");
        int count = check(Files.readAllLines(Path.of(args[0])));
        System.out.println("Validated " + count + " routes offline");
    }

    static int check(List<String> lines) {
        var entries = new ArrayList<String>();
        var numbers = new ArrayList<Integer>();
        for (int i=0; i<lines.size(); i++) {
            String value = lines.get(i).strip();
            if (value.isEmpty() || value.startsWith("#")) continue;
            if (value.contains(";")) throw badLine(i+1);
            entries.add(value);
            numbers.add(i+1);
        }
        if (entries.isEmpty()) throw new IllegalArgumentException("No routes configured");
        try {
            return MonitorCatalog.validate(new TargetCatalog("", "", "", "", null),
                    entries, 3000, new InMemoryDnsResolver()).size();
        } catch (MonitorCatalog.InvalidRoute error) {
            throw badLine(numbers.get(error.entry-1));
        }
    }

    private static IllegalArgumentException badLine(int line) {
        return new IllegalArgumentException("Invalid route at line " + line +
                ". Check columns, URL and IP, duplicate paths and shared host pins.");
    }
}
