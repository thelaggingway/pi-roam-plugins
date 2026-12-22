// Amp on the server.

import { serviceFacet } from "../shared/service/serve.server.ts";
import { ampNames, ampService } from "./contract.ts";
import { ampDemo } from "./demo.server.ts";

export default serviceFacet(ampNames, ampService, ampDemo());
