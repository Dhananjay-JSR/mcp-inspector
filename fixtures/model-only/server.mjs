import { run } from "../_shared/app-server.mjs";
import { view } from "../_shared/view.mjs";

run({
  visibility: ["model"],
  viewText: view({
    after: 'request("tools/call", { name: "roll_dice", arguments: {} });',
  }),
});
