import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import DemoApp from "./DemoApp";
import "./style.css";

const isDemoMode = new URLSearchParams(window.location.search).get("demo") === "1";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isDemoMode ? <DemoApp /> : <App />}
  </React.StrictMode>,
);
