import { permanentRedirect } from "next/navigation";

/** The partner page moved when ROTA grew beyond bin rounds. */
export default function OperatorsPage(): never { permanentRedirect("/partners"); }
