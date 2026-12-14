package io.github.zohijink.mapi.analysis;

import java.io.ByteArrayInputStream;
import javax.xml.XMLConstants;
import javax.xml.stream.*;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

// Small, data-only subset of XML. Convert repeated item elements to an array.
final class SafeXml {
    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;
    private int elements;

    JsonNode parse(byte[] body) throws XMLStreamException {
        var factory = XMLInputFactory.newDefaultFactory();
        factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
        factory.setProperty(XMLConstants.ACCESS_EXTERNAL_DTD, "");
        factory.setXMLResolver((publicId, systemId, base, namespace) -> {
            throw invalid();
        });
        var reader = factory.createXMLStreamReader(new ByteArrayInputStream(body), "UTF-8");
        try {
            var root = NODES.objectNode();
            while (reader.hasNext()) {
                int event = reader.next();
                if (event == XMLStreamConstants.START_ELEMENT) {
                    if (!root.isEmpty()) throw invalid();
                    String name = reader.getLocalName();
                    root.set(name, element(reader, 1));
                } else if (forbidden(event)) throw invalid();
            }
            if (root.isEmpty()) throw invalid();
            return root;
        } finally {
            reader.close();
        }
    }

    private JsonNode element(XMLStreamReader reader, int depth) throws XMLStreamException {
        if (++elements > 2048 || depth > 32 || reader.getLocalName().length() > 128
                || reader.getAttributeCount() > 16 || reader.getNamespaceCount() > 16) throw invalid();
        ObjectNode children = NODES.objectNode();
        StringBuilder text = new StringBuilder();
        while (reader.hasNext()) {
            int event = reader.next();
            if (forbidden(event)) throw invalid();
            if (event == XMLStreamConstants.END_ELEMENT) {
                if (children.isEmpty()) return NODES.stringNode(text.toString().strip());
                if (!text.toString().isBlank()) throw invalid();
                return children;
            }
            if (event == XMLStreamConstants.START_ELEMENT) {
                String name = reader.getLocalName();
                JsonNode value = element(reader, depth + 1);
                if (name.equals("item")) {
                    if (!children.has(name)) children.putArray(name);
                    ((tools.jackson.databind.node.ArrayNode) children.get(name)).add(value);
                } else {
                    if (children.has(name)) throw invalid();
                    children.set(name, value);
                }
            } else if (reader.isCharacters()) {
                if (text.length() + reader.getTextLength() > 8192) throw invalid();
                text.append(reader.getText());
            }
        }
        throw invalid();
    }

    private boolean forbidden(int event) {
        return event == XMLStreamConstants.DTD || event == XMLStreamConstants.ENTITY_REFERENCE
                || event == XMLStreamConstants.PROCESSING_INSTRUCTION;
    }

    private XMLStreamException invalid() { return new XMLStreamException("Unsupported XML"); }
}
