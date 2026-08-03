import { createRoot } from "react-dom/client";
import App from "./App";
import { applySession, startSessionPersistence } from "./state/session";
import "./styles.css";

// URL params / saved session must apply before the first frame renders
applySession();
startSessionPersistence();

createRoot(document.getElementById("root")!).render(<App />);
