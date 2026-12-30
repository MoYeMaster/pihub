// One feedback host per Web facet. Never carry a pending destructive action across a reload.
import { Button, Modal } from "@earendil-works/elanor-react";
import { createPortal } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useState } from "react";
import type { Feedback } from "./contract.web.ts";

type Notice = { text: string; kind: "success" | "error" };

export function createFeedback() {
  let ask: ((text: string | undefined) => void) | undefined;
  let show: ((notice: Notice) => void) | undefined;
  let pending: ((answer: boolean) => void) | undefined;

  function finish(answer: boolean) {
    const resolve = pending;
    pending = undefined;
    ask?.(undefined);
    resolve?.(answer);
  }

  const feedback: Feedback = {
    confirm(text) {
      if (!ask || pending) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        pending = resolve;
        ask?.(text);
      });
    },
    notify(kind, text) { show?.({ kind, text }); },
  };

  function FeedbackHost() {
    const [question, setQuestion] = useState<string>();
    const [notice, setNotice] = useState<Notice>();
    useLayoutEffect(() => {
      ask = setQuestion;
      show = setNotice;
      const cancel = () => finish(false);
      window.addEventListener("pagehide", cancel);
      window.addEventListener("popstate", cancel);
      return () => {
        window.removeEventListener("pagehide", cancel);
        window.removeEventListener("popstate", cancel);
        ask = undefined;
        show = undefined;
        cancel();
      };
    }, []);
    useLayoutEffect(() => {
      if (notice?.kind !== "success") return;
      const timer = window.setTimeout(() => setNotice(undefined), 4500);
      return () => window.clearTimeout(timer);
    }, [notice]);
    return <>
      {question !== undefined && <Modal.Root open onOpenChange={(open) => { if (!open) finish(false); }}>
        <Modal.Portal>
          <Modal.Backdrop variant="blur" />
          <Modal.Viewport>
            <Modal.Popup className="forge-ui-confirm" aria-describedby="forge-confirm-message">
              <Modal.Title>确认操作</Modal.Title>
              <p id="forge-confirm-message">{question}</p>
              <footer>
                <Button type="button" onClick={() => finish(false)}>取消</Button>
                <Button type="button" onClick={() => finish(true)}>确认</Button>
              </footer>
            </Modal.Popup>
          </Modal.Viewport>
        </Modal.Portal>
      </Modal.Root>}
      {notice && createPortal(<div className="forge-ui-notice" data-forge-state={notice.kind}>
        <span role={notice.kind === "error" ? "alert" : "status"}>{notice.text}</span>
        <Button type="button" onClick={() => setNotice(undefined)}>关闭</Button>
      </div>, document.body)}
    </>;
  }
  return { feedback, FeedbackHost };
}
