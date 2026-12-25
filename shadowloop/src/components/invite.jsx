// 採点の前に、招待コード・録音の扱いへの同意・年齢をたずねる画面と、今日の残り回数。

import { useEffect, useState } from "react";
import "../styles/invite.css";
import { checkInvite, saveInvite, savedInvite } from "../lib/invite";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";

/** @param {{open: boolean, onClose: () => void, onReady: () => void}} props onReady: 提出できる状態になった */
export function InviteDialog({ open, onClose, onReady }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="onboarding-dialog invite-dialog">
        {/* 開くたびに作り直し、チェックは毎回、本人が入れる */}
        <InviteForm onReady={onReady} />
      </DialogContent>
    </Dialog>
  );
}

function InviteForm({ onReady }) {
  const [code, setCode] = useState(savedInvite);
  const [consent, setConsent] = useState(false);
  const [adult, setAdult] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await checkInvite(code, { consent, adult });
      saveInvite(code);
      onReady();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="onboarding-form">
      <DialogHeader>
        <DialogTitle>採点を始める前に</DialogTitle>
        <DialogDescription>
          いまは招待した方だけの試用です。招待した方の採点は1日1回まで、無料で使えます。
        </DialogDescription>
      </DialogHeader>
      <label>
        <span>招待コード</span>
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="ABCD-2345"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
        {error && (
          <small role="alert" className="invite-error">
            {error}
          </small>
        )}
      </label>
      <label className="consent-check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>
          <strong>録音と文字を、米国のAI会社が処理することに同意します</strong>
          <small>
            提出した録音はOpenAI（米国）へ、聞き取った文字はAnthropic（米国）へ送り、採点に使います。録音はこのアプリのサーバーに残しません。サーバーに残すのは、採点結果の文字（約1日）、提出した回数と時刻（約60日）、同意した時刻と招待コードの番号です。
          </small>
        </span>
      </label>
      <label className="consent-check">
        <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
        <span>
          <strong>18歳以上です</strong>
          <small>試用は18歳以上の方に限っています。</small>
        </span>
      </label>
      <DialogFooter>
        <Button
          type="submit"
          className="primary-cta onboarding-cta"
          disabled={busy || !code.trim() || !consent || !adult}
        >
          {busy ? "確認しています" : "同意して提出する"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 「今日の採点：あと1回」。受け付けを止めているときは、そのお知らせ。コードがない・確認できないときは何も出さない。 */
export function RemainingToday() {
  const [state, setState] = useState(null);
  useEffect(() => {
    let live = true;
    if (savedInvite())
      checkInvite(savedInvite()).then(
        (next) => live && setState(next),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, []);
  if (!state) return null;
  return (
    <p className="remaining-today" role="status">
      {state.paused
        ? "いまは新しい提出の受け付けを止めています。練習と過去の記録は、そのまま使えます。"
        : state.remaining > 0
          ? `今日の採点：あと${state.remaining}回`
          : "今日の採点は終わりました。日本時間の0時を過ぎると、また提出できます。"}
    </p>
  );
}
