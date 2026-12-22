import * as vscode from "vscode";
import type { Notifier } from "@dhananjay-jsr/mcp-inspector-core";

/**
 * VS Code shell for the transport's UI port. The transport only knows
 * `info` / `withProgress` / `openExternal`; this is the adapter.
 */
export const vscodeNotifier: Notifier = {
  info(message) {
    void vscode.window.showInformationMessage(message);
  },

  withProgress(title, task) {
    return vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title,
        cancellable: true,
      },
      (_progress, token) => task(token),
    );
  },

  async openExternal(url) {
    if (vscode.env.uiKind === vscode.UIKind.Web) {
      // VS Code for the Web rebuilds a Uri with encodeURI(uri.toString(true))
      // before opening it, which double-encodes percent escapes in the query.
      // An OAuth authorize URL carries a percent-encoded redirect_uri, so it
      // arrives at the provider corrupted. The web API keeps a string target
      // verbatim when it already matches its parsed Uri, so pass the URL as a
      // string there. Desktop is unaffected and still opens a Uri.
      await vscode.env.openExternal(url as unknown as vscode.Uri);
      return;
    }
    await vscode.env.openExternal(vscode.Uri.parse(url));
  },
};
