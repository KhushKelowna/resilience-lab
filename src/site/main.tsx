import "@fontsource/dela-gothic-one/latin-400.css";
import "@fontsource-variable/instrument-sans";
import "./style.css";
import { render } from "preact";
import { App } from "./app.tsx";

const root = document.getElementById("app");
if (root) render(<App />, root);
