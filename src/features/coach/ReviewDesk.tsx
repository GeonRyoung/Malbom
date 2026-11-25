import { useEffect, useState } from "react";
import { reviews, share, revoke } from "./http";
import { TherapistReview, type Review } from "./TherapistReview";
import { sliceCard } from "./cards";
import { practicalPilot } from "./practical";
import { useAuth } from "../../auth/useAuth";
import "./reviewDesk.css";
const key = (r: Review) =>
  JSON.stringify([r.slice.resultId, r.slice.syllableRef]);
const label = (r: Review) => {
  const c = sliceCard(r.slice);
  return c.code === "TARGET_MATCH"
    ? "차이 없음"
    : c.code === "REVIEW_REQUIRED"
      ? "판정 보류"
      : c.rows[0].target_syllable + " · 음절 확인";
};
export function ReviewDesk() {
  const { user } = useAuth();
  return user ? <Desk key={user.id} /> : null;
}
function Desk() {
  const [items, set] = useState<Review[] | null>(null),
    [error, fail] = useState(false),
    [sequence, refresh] = useState(0),
    [selected, pick] = useState(""),
    [notice, say] = useState("");
  const reload = () => {
    set(null);
    fail(false);
    refresh((n) => n + 1);
  };
  useEffect(() => {
    const c = new AbortController();
    reviews(c.signal).then(
      (v) => {
        if (!c.signal.aborted) set(v.items);
      },
      () => {
        if (!c.signal.aborted) fail(true);
      },
    );
    return () => c.abort();
  }, [sequence]);
  const r = items?.find((x) => key(x) === selected);
  return (
    <section className="reviewdesk">
      <header>
        <div>
          <small>치료사 공간　/　연습 관리</small>
          <h1>{r ? "AI 설명 · 근거 검토" : "결과 · 피드백"}</h1>
          <p>분석에서 표시한 내용과 확인한 근거만 보호자에게 공유합니다.</p>
        </div>
        <button
          onClick={() => {
            say("");
            reload();
          }}
        >
          새로 조회
        </button>
      </header>
      <p role="status">{notice}</p>
      {error ? (
        <p role="alert">검토 목록을 불러올 수 없습니다.</p>
      ) : !items ? (
        <p>결과 확인 중…</p>
      ) : (
        <>
          <div className="metrics">
            {[
              ["검토 항목", items.length],
              ["공유 중", items.filter((x) => x.publishedGrant).length],
              [
                "근거 후보 있음",
                items.filter((x) => x.candidates.length).length,
              ],
            ].map(([s, n]) => (
              <article key={s}>
                <small>{s}</small>
                <strong>{n}건</strong>
              </article>
            ))}
          </div>
          <div className="panels">
            <article>
              <h2>최근 결과</h2>
              {!items.length && <p>검토할 결과가 없습니다.</p>}
              {items.map((x) => (
                <button
                  className="reviewrow"
                  data-attempt={x.slice.resultId}
                  key={key(x)}
                  aria-pressed={key(x) === selected}
                  onClick={() => {
                    pick(key(x));
                    say("");
                  }}
                >
                  <b>{label(x)}</b>
                  <small>
                    연습 {x.slice.resultId.slice(-8)}　·　
                    {x.publishedGrant ? "공유 중" : "미공유"}
                  </small>
                </button>
              ))}
            </article>
            <article>
              {r ? (
                <Decision
                  key={JSON.stringify(r)}
                  r={r}
                  done={(msg) => {
                    say(msg);
                    reload();
                  }}
                />
              ) : (
                <>
                  <h2>공유 전 검토</h2>
                  <p>왼쪽에서 연습 결과를 선택해 주세요.</p>
                  <p>
                    근거가 없으면 설명을 만들지 않고 결과 카드만 공유합니다.
                  </p>
                </>
              )}
            </article>
          </div>
        </>
      )}
    </section>
  );
}
function Decision({ r, done }: { r: Review; done: (s: string) => void }) {
  const [approveTarget, setApproveTarget] = useState(false);
  const available =
    practicalPilot() &&
    sliceCard(r.slice).code === "SYLLABLE_DIFFERENCE" &&
    r.candidates.length > 0 && r.practicalTarget;
  return (
    <>
      <small>검토 기준　/　연습 {r.slice.resultId.slice(-8)}</small>
      {!r.candidates.length && (
        <p className="caution">
          확인할 근거가 없습니다. 추가 설명 없이 결과 카드만 제공할 수 있습니다.
        </p>
      )}
      {available && (
        <label className="target">
          <input type="checkbox" checked={approveTarget} onChange={e => setApproveTarget(e.target.checked)} />
          보호자 질문에 연습 낱말 ‘{r.practicalTarget}’ 사용 허용
        </label>
      )}
      <TherapistReview
        review={r}
        onShare={async (body) => {
          const req =
            available && approveTarget && r.practicalTarget && body.evidenceRefs.length
              ? { ...body, practicalTarget: r.practicalTarget }
              : body;
          await share(req);
          done("공유되었습니다.");
        }}
        onRevoke={async (id, body) => {
          await revoke(id, body);
          done("공유를 철회했습니다.");
        }}
      />
    </>
  );
}
