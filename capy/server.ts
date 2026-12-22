// Capy on the server.

import { serviceFacet } from "../shared/service/serve.server.ts";
import { capyNames, capyService } from "./contract.ts";
import { capyDemo } from "./demo.server.ts";

export default serviceFacet(capyNames, capyService, capyDemo());
