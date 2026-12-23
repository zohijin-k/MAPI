import { useEffect, useState } from "react";
import { saveRouteScroll, useRouteScroll } from "./navigation";
import { createRoot } from "react-dom/client";
import "./style.css";
import "./explorer.css";
import "./dropdowns.css";
import { Operations, Rail } from "./Operations";
import "./operations.css";
import "./management.css";
import { Workspace } from "./Workspace";
import "./workspace.css";
import "./glass.css";
function App() {
  function read() {
    const hash = location.hash.slice(1);
    if (
      /^(overview|services|register(?:\/\d+)?|service\/\d+|observations(?:\/\d+(?:\/\d+)?)?|observation\/\d+|difference\/\d+\/\d+)$/.test(
        hash,
      )
    )
      return hash;
    return /^(test|library|new|history|(api|edit|execute|repeat|result)\/\d+|compare\/\d+\/\d+)$/.test(
      hash,
    )
      ? hash
      : "overview";
  }
  const [route, change] = useState(read);
  useRouteScroll(route);
  useEffect(() => {
    history.scrollRestoration = "manual";
    function navigate() {
      const next = read();
      if (next === route) return;
      saveRouteScroll(route);
      // Keep the navigation live while the new page loads.
      change(next);
    }
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, [route]);
  const operations =
    /^(overview|services?|register|observations?|difference)(\/|$)/.test(route);
  return (
    <div className="shell">
      <Rail current={route} />
      {operations ? (
        <Operations route={route} key={route} />
      ) : (
        <Workspace route={route} key={route} />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
