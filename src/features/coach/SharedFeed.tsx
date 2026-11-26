import { useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { useAuth } from "../../auth/useAuth";
import { PATHS as P } from "../../routes/paths";
import { grants, askGrant, detailGrant } from "./http";
import { ApprovedParentChat, type Grant } from "./ApprovedParentChat";
import { sliceCard } from "./cards";
import { PronunciationQuestion } from "./PronunciationQuestion";
export function SharedFeed({ results }: { results: boolean }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  return user ? (
    <Feed
      key={JSON.stringify([user.id, results, params.toString()])}
      results={results}
      id={params.get("share")}
    />
  ) : null;
}
function Feed({ results, id }: { results: boolean; id: string | null }) {
  const [items, set] = useState<Grant[] | null>(null),
    [error, fail] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    grants(c.signal).then(
      (v) => {
        if (!c.signal.aborted) set(v.items);
      },
      () => {
        if (!c.signal.aborted) fail(true);
      },
    );
    return () => c.abort();
  }, []);
  const g = items?.find((x) => x.grantRef === id);
  return (
    <>
      <small>보호자 공간　/　치료사가 공유한 자료</small>
      <h1>
        {results
          ? id
            ? "연습 결과 상세"
            : "공유된 연습 결과"
          : "치료사 피드백"}
      </h1>
      <PronunciationQuestion />
      {error ? (
        <p role="alert">공유 상태를 확인할 수 없습니다.</p>
      ) : !items ? (
        <p>공유 확인 중…</p>
      ) : id && results ? (
        <div className="tile results">
          {g ? (
            <ApprovedParentChat
              grant={g}
              ask={askGrant(g.grantRef)}
              detail={detailGrant(g.grantRef)}
            />
          ) : (
            <p>공유된 결과를 볼 수 없습니다.</p>
          )}
          <Link to={P.parentResults}>결과 목록으로</Link>
        </div>
      ) : items.length ? (
        items.map((x) => {
          const c = sliceCard(x.slice);
          return (
            <article className="tile" key={x.grantRef}>
              <small>{results ? "연습 결과" : "담당 치료사"} · 공유됨</small>
              <h2>{c.rows[0]?.target_syllable ?? "연습"}　결과 카드</h2>
              <p>
                {x.evidence.length
                  ? "확인된 근거가 함께 공유되었어요."
                  : "추가 설명 없이 결과 카드만 공유되었어요."}
              </p>
              <Link
                className="cta"
                to={
                  P.parentResults + "?share=" + encodeURIComponent(x.grantRef)
                }
              >
                공유된 연습 결과 보기
              </Link>
            </article>
          );
        })
      ) : (
        <p className="tile">공유된 결과가 없습니다.</p>
      )}
    </>
  );
}
