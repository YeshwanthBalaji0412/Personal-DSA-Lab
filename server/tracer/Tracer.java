import com.sun.jdi.*;
import com.sun.jdi.connect.*;
import com.sun.jdi.event.*;
import com.sun.jdi.request.*;
import java.util.*;
import java.io.*;
import java.nio.file.*;

/**
 * Java step-tracer built on JDI.
 *
 * Launches the user's compiled program in a child JVM, single-steps through
 * ONLY the user's own classes (java.*, jdk.*, etc. are excluded), and at every
 * source line records the values of all visible local variables.
 *
 * Usage:
 *   java -cp <tracerClasspath> Tracer <mainClass> <userClasspath> <stdinFile> <programOutFile>
 *
 * Emits the full trace as a single JSON object on THIS process's stdout:
 *   { "steps": [ {step,line,method,depth,vars:{name:value}}, ... ],
 *     "truncated": bool, "stepCount": n }
 */
public class Tracer {
    static final int MAX_STEPS    = 25000; // hard cap on recorded lines
    static final int MAX_ELEMS    = 100;   // max array/collection elements shown
    static final int MAX_STRLEN   = 200;   // max string length shown
    static final int MAX_DEPTH    = 3;     // nesting depth for arrays/objects

    public static void main(String[] args) throws Exception {
        String mainClass     = args[0];
        String userClasspath = args[1];
        String stdinFile     = args[2];
        String programOutFile= args[3];

        LaunchingConnector connector = Bootstrap.virtualMachineManager().defaultConnector();
        Map<String, Connector.Argument> a = connector.defaultArguments();
        a.get("main").setValue(mainClass);
        a.get("options").setValue("-Xmx256m -cp \"" + userClasspath + "\"");

        VirtualMachine vm = connector.launch(a);
        Process proc = vm.process();

        // Feed test-case stdin to the user program.
        Thread inPump = new Thread(() -> {
            try (OutputStream os = proc.getOutputStream()) {
                byte[] data = Files.exists(Paths.get(stdinFile))
                        ? Files.readAllBytes(Paths.get(stdinFile)) : new byte[0];
                os.write(data);
                os.flush();
            } catch (IOException ignored) {}
        });
        inPump.setDaemon(true);
        inPump.start();

        // Capture the user program's stdout + stderr into the program-output file.
        OutputStream progOut = new BufferedOutputStream(new FileOutputStream(programOutFile));
        Thread outPump = pump(proc.getInputStream(), progOut);
        Thread errPump = pump(proc.getErrorStream(), progOut);

        EventRequestManager erm = vm.eventRequestManager();
        StringBuilder json = new StringBuilder();
        json.append("{\"steps\":[");

        int stepCount = 0;
        boolean truncated = false;
        boolean first = true;
        StepRequest stepReq = null;

        EventQueue queue = vm.eventQueue();
        boolean running = true;
        while (running) {
            EventSet set = queue.remove();
            for (Event ev : set) {
                if (ev instanceof VMStartEvent) {
                    ThreadReference t = ((VMStartEvent) ev).thread();
                    stepReq = erm.createStepRequest(t, StepRequest.STEP_LINE, StepRequest.STEP_INTO);
                    stepReq.addClassExclusionFilter("java.*");
                    stepReq.addClassExclusionFilter("javax.*");
                    stepReq.addClassExclusionFilter("jdk.*");
                    stepReq.addClassExclusionFilter("sun.*");
                    stepReq.addClassExclusionFilter("com.sun.*");
                    stepReq.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
                    stepReq.enable();
                } else if (ev instanceof StepEvent) {
                    StepEvent se = (StepEvent) ev;
                    try {
                        Location loc = se.location();
                        int line = loc.lineNumber();
                        if (line < 0) continue; // synthetic / no line info
                        String method = loc.method().name();
                        ThreadReference t = se.thread();
                        int depth = t.frameCount();
                        StackFrame frame = t.frame(0);

                        // Collect ALL (name,value) pairs first. We must read every
                        // value before formatting any of them, because formatting an
                        // object may invokeMethod (toString), which invalidates this
                        // stack frame and would make later getValue() calls fail.
                        LinkedHashMap<String, Value> collected = new LinkedHashMap<>();
                        try {
                            for (LocalVariable lv : frame.visibleVariables()) {
                                try { collected.put(lv.name(), frame.getValue(lv)); }
                                catch (Exception e) { /* not yet in scope */ }
                            }
                        } catch (AbsentInformationException ignored) {}

                        StringBuilder vars = new StringBuilder("{");
                        boolean vf = true;
                        for (Map.Entry<String, Value> e : collected.entrySet()) {
                            if (!vf) vars.append(",");
                            vf = false;
                            vars.append(jstr(e.getKey())).append(":")
                                .append(jstr(format(e.getValue(), MAX_DEPTH)));
                        }
                        vars.append("}");

                        if (!first) json.append(",");
                        first = false;
                        json.append("{\"step\":").append(stepCount)
                            .append(",\"line\":").append(line)
                            .append(",\"method\":").append(jstr(method))
                            .append(",\"depth\":").append(depth)
                            .append(",\"vars\":").append(vars)
                            .append("}");

                        stepCount++;
                        if (stepCount >= MAX_STEPS) {
                            truncated = true;
                            if (stepReq != null) stepReq.disable();
                        }
                    } catch (IncompatibleThreadStateException | InvalidStackFrameException ignored) {}
                } else if (ev instanceof VMDeathEvent || ev instanceof VMDisconnectEvent) {
                    running = false;
                }
            }
            if (running) set.resume();
        }

        try { outPump.join(2000); } catch (InterruptedException ignored) {}
        try { errPump.join(2000); } catch (InterruptedException ignored) {}
        progOut.flush();
        progOut.close();

        json.append("],\"truncated\":").append(truncated)
            .append(",\"stepCount\":").append(stepCount).append("}");
        System.out.print(json);
        System.out.flush();
    }

    static Thread pump(InputStream in, OutputStream out) {
        Thread t = new Thread(() -> {
            byte[] buf = new byte[8192];
            int n;
            try { while ((n = in.read(buf)) != -1) { synchronized (out) { out.write(buf, 0, n); } } }
            catch (IOException ignored) {}
        });
        t.setDaemon(true);
        t.start();
        return t;
    }

    /** Format a JDI value into a short human-readable string. */
    static String format(Value v, int depth) {
        if (v == null) return "null";
        if (v instanceof StringReference) {
            String s = ((StringReference) v).value();
            if (s.length() > MAX_STRLEN) s = s.substring(0, MAX_STRLEN) + "…";
            return "\"" + s + "\"";
        }
        if (v instanceof CharValue)    return "'" + ((CharValue) v).value() + "'";
        if (v instanceof BooleanValue) return String.valueOf(((BooleanValue) v).value());
        if (v instanceof IntegerValue) return String.valueOf(((IntegerValue) v).value());
        if (v instanceof LongValue)    return String.valueOf(((LongValue) v).value());
        if (v instanceof ShortValue)   return String.valueOf(((ShortValue) v).value());
        if (v instanceof ByteValue)    return String.valueOf(((ByteValue) v).value());
        if (v instanceof FloatValue)   return String.valueOf(((FloatValue) v).value());
        if (v instanceof DoubleValue)  return String.valueOf(((DoubleValue) v).value());
        if (v instanceof ArrayReference) {
            ArrayReference arr = (ArrayReference) v;
            if (depth <= 0) return "[…](" + arr.length() + ")";
            StringBuilder sb = new StringBuilder("[");
            int len = arr.length();
            int show = Math.min(len, MAX_ELEMS);
            List<Value> vals = show > 0 ? arr.getValues(0, show) : Collections.emptyList();
            for (int i = 0; i < show; i++) {
                if (i > 0) sb.append(", ");
                sb.append(format(vals.get(i), depth - 1));
            }
            if (len > show) sb.append(", …+").append(len - show);
            sb.append("]");
            return sb.toString();
        }
        if (v instanceof ObjectReference) {
            ObjectReference obj = (ObjectReference) v;
            String typeName = obj.referenceType().name();
            String simple = typeName.substring(typeName.lastIndexOf('.') + 1);
            // Try toString() for common JDK value types (lists, maps, sets, wrappers, StringBuilder).
            if (depth > 0 && isCommon(typeName)) {
                String s = tryToString(obj);
                if (s != null) {
                    if (s.length() > MAX_STRLEN) s = s.substring(0, MAX_STRLEN) + "…";
                    return s;
                }
            }
            return simple + "@" + obj.uniqueID();
        }
        return v.toString();
    }

    // Only render toString() for value-like types DSA learners care about.
    // Everything else (Scanner, BufferedReader, custom objects) shows as Type@id.
    static final Set<String> COMMON = new HashSet<>(Arrays.asList(
        "java.util.ArrayList", "java.util.LinkedList", "java.util.Arrays$ArrayList",
        "java.util.HashMap", "java.util.LinkedHashMap", "java.util.TreeMap",
        "java.util.HashSet", "java.util.LinkedHashSet", "java.util.TreeSet",
        "java.util.Stack", "java.util.ArrayDeque", "java.util.PriorityQueue",
        "java.util.Vector", "java.util.Collections$UnmodifiableRandomAccessList",
        "java.lang.StringBuilder", "java.lang.StringBuffer",
        "java.lang.Integer", "java.lang.Long", "java.lang.Short", "java.lang.Byte",
        "java.lang.Double", "java.lang.Float", "java.lang.Boolean", "java.lang.Character"
    ));

    static boolean isCommon(String t) {
        return COMMON.contains(t)
            || t.startsWith("java.util.Immutable")        // List.of(...) etc.
            || t.endsWith("List") || t.endsWith("Map")
            || t.endsWith("Set") || t.endsWith("Deque") || t.endsWith("Queue");
    }

    /** Invoke toString() on the suspended thread to render collections nicely. */
    static String tryToString(ObjectReference obj) {
        try {
            ReferenceType rt = obj.referenceType();
            List<Method> ms = rt.methodsByName("toString", "()Ljava/lang/String;");
            if (ms.isEmpty()) return null;
            ThreadReference t = findOwningThread(obj);
            if (t == null) return null;
            Value r = obj.invokeMethod(t, ms.get(0), Collections.emptyList(),
                    ObjectReference.INVOKE_SINGLE_THREADED);
            return (r instanceof StringReference) ? ((StringReference) r).value() : null;
        } catch (Throwable e) {
            return null;
        }
    }

    static ThreadReference findOwningThread(ObjectReference obj) {
        try {
            for (ThreadReference t : obj.virtualMachine().allThreads()) {
                if (t.isSuspended() && t.frameCount() > 0) return t;
            }
        } catch (Exception ignored) {}
        return null;
    }

    /** JSON-escape a string. */
    static String jstr(String s) {
        if (s == null) return "null";
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"':  sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n");  break;
                case '\r': sb.append("\\r");  break;
                case '\t': sb.append("\\t");  break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        sb.append("\"");
        return sb.toString();
    }
}
