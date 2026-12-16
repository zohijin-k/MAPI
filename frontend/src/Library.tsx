import { useState, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  type Api,
  type Catalog,
  type Parameters,
  labels,
  request,
} from "./model";
import { Icon, RecordPager } from "./Records";
import { useCapacity, Empty } from "./shared";

export type Config = { target: string; parameters: Parameters };
export const blank: Parameters = { pageNo: null, numOfRows: null, type: null };
export function defaults(catalog: Catalog, target: string): Config {
  const preview = catalog.previews[target];
  return {
    target,
    parameters: preview
      ? {
          pageNo: Number(preview.pageNo),
          numOfRows: Number(preview.numOfRows),
          type: (preview._type || preview.dataType).toLowerCase(),
        }
      : target === "stations"
        ? { pageNo: 1, numOfRows: 10, type: "json" }
        : blank,
  };
}
function endpoint(catalog: Catalog, key: string) {
  const label = catalog.projects[key] || labels[key];
  return (label ? label + " · " : "") + catalog.targets[key];
}
export function Endpoint({
  value,
  catalog,
  onChange,
  locked = false,
}: {
  value: string;
  catalog: Catalog;
  onChange: (target: string) => void;
  locked?: boolean;
}) {
  const options = Object.keys(catalog.targets);
  return (
    <div className="endpointInput">
      <code>GET</code>
      <select
        required
        aria-label="엔드포인트"
        name="target"
        value={value}
        disabled={locked || !options.length}
        title={catalog.targets[value]}
        onChange={(ev) => onChange(ev.target.value)}
      >
        <option value="" disabled>
          {options.length ? "허용된 엔드포인트 선택" : "허용된 엔드포인트 없음"}
        </option>
        {value && !catalog.targets[value] && (
          <option value={value} disabled>
            허용 해제됨
          </option>
        )}
        {options
          .sort((a, b) =>
            endpoint(catalog, a).localeCompare(endpoint(catalog, b), "ko"),
          )
          .map((key) => (
            <option key={key} value={key}>
              {endpoint(catalog, key)}
            </option>
          ))}
      </select>
    </div>
  );
}

export function QueryFields({
  config,
  catalog,
  change,
  definition = false,
  disabled = false,
}: {
  config: Config;
  catalog: Catalog;
  change: (p: Parameters) => void;
  definition?: boolean;
  disabled?: boolean;
}) {
  const { target, parameters: p } = config;
  const supported = !!catalog.previews[target] || target === "stations";
  const keys = (["pageNo", "numOfRows", "type"] as const).filter(
    (k) => p[k] != null || (definition && supported),
  );
  if (!keys.length) return null;
  return (
    <fieldset className="queryFields" disabled={disabled}>
      <legend>쿼리 파라미터</legend>
      <div>
        {keys.map((key) => {
          const label =
            key === "type" ? (target === "kma" ? "dataType" : "_type") : key;
          return (
            <label key={key}>
              <code>{label}</code>
              {key === "type" ? (
                <select
                  name={key}
                  value={p.type ?? ""}
                  required={!definition}
                  onChange={(ev) =>
                    change({ ...p, type: ev.target.value || null })
                  }
                >
                  {definition && <option value="">미지정</option>}
                  <option value="json">JSON</option>
                  <option value="xml">XML</option>
                </select>
              ) : (
                <input
                  name={key}
                  type="number"
                  min={1}
                  max={key === "pageNo" ? 10000 : 100}
                  required={!definition}
                  value={p[key] ?? ""}
                  placeholder={key === "pageNo" ? "1~10000" : "1~100"}
                  onChange={(ev) =>
                    change({
                      ...p,
                      [key]:
                        ev.target.value === ""
                          ? definition
                            ? null
                            : ""
                          : Number(ev.target.value),
                    })
                  }
                />
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
function Dialog({
  title,
  close,
  children,
  busy,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="apiDialog"
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button disabled={busy} onClick={close} aria-label="닫기">
          <Icon name="close" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function Editor({
  api,
  catalog,
  initial,
  close,
  saved,
}: {
  api?: Api;
  catalog: Catalog;
  initial?: Config;
  close: () => void;
  saved: (api: Api) => void;
}) {
  const [config, set] = useState<Config>(
    initial ?? {
      target: api?.target || "",
      parameters: api?.parameters || blank,
    },
  );
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const target = config.target;
  return (
    <Dialog title={api ? "API 수정" : "API 등록"} close={close} busy={busy}>
      <form
        onSubmit={async (ev) => {
          ev.preventDefault();
          if (busy || !catalog.targets[target]) return;
          const form = new FormData(ev.currentTarget);
          wait(true);
          fail("");
          try {
            saved(
              await request<Api>(
                api ? "apis/" + api.id : "apis",
                api ? "PUT" : "POST",
                {
                  name: form.get("name"),
                  description: form.get("description") || null,
                  documentationUrl: form.get("documentationUrl") || null,
                  method: "GET",
                  ...config,
                },
              ),
            );
          } catch (err) {
            fail((err as Error).message);
          } finally {
            wait(false);
          }
        }}
      >
        <label>
          API 이름
          <input
            autoFocus
            name="name"
            required
            pattern=".*\S.*"
            maxLength={100}
            placeholder="API 이름 입력"
            defaultValue={api?.name}
          />
        </label>
        <div className="endpointField">
          엔드포인트
          <Endpoint
            catalog={catalog}
            value={target}
            onChange={(k) => set(defaults(catalog, k))}
          />
        </div>
        <label>
          설명 (선택)
          <input
            name="description"
            maxLength={400}
            defaultValue={api?.description || ""}
            placeholder="API 용도"
          />
        </label>
        <label>
          문서 URL (선택)
          <input
            type="url"
            name="documentationUrl"
            maxLength={512}
            placeholder="https://"
            defaultValue={api?.documentationUrl || ""}
          />
        </label>
        <QueryFields
          definition
          catalog={catalog}
          config={config}
          change={(parameters) => set({ ...config, parameters })}
        />
        {error && <div role="alert">{error}</div>}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            취소
          </button>
          <button
            className="primary"
            disabled={busy || !catalog.targets[target]}
          >
            저장
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

export function Library({
  apis,
  catalog,
  removed,
}: {
  apis: Api[];
  catalog: Catalog;
  removed: (api: Api) => void;
}) {
  const [term, search] = useState(""),
    [index, set] = useState(0);
  const [deleting, remove] = useState<Api>(),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const filtered = apis.filter((a) =>
    (a.name + " " + (catalog.targets[a.target || ""] || ""))
      .toLowerCase()
      .includes(term.trim().toLowerCase()),
  );
  const [slot, capacity] = useCapacity(20, ".apiToolbar,.projectHeading");
  const pages = Math.ceil(filtered.length / capacity),
    page = Math.min(index, Math.max(0, pages - 1));
  return (
    <div className="apiSlot" ref={slot}>
      <div className="projectTable apiTable">
        <div className="apiToolbar">
          <label className="apiSearch">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10" cy="10" r="6" />
              <path d="m15 15 6 6" />
            </svg>
            <input
              type="search"
              aria-label="API 검색"
              placeholder="API 검색"
              value={term}
              onChange={(ev) => {
                search(ev.target.value);
                set(0);
              }}
            />
          </label>
          <span>
            {term ? "검색" : "전체"} {filtered.length}개
          </span>
        </div>
        <div className="apiRow projectHeading">
          <span>API 이름</span>
          <span>방식</span>
          <span>엔드포인트</span>
          <span>관리</span>
        </div>
        {filtered.slice(page * capacity, (page + 1) * capacity).map((a) => {
          const address = catalog.targets[a.target || ""];
          const menu = "apiMenu-" + a.id;
          return (
            <div className="apiRow" key={a.id}>
              <a className="apiName" title={a.name} href={"#edit/" + a.id}>
                {a.name}
              </a>
              <code className="apiMethod">{a.method}</code>
              <code className="apiAddress" title={address}>
                {address ? new URL(address).pathname : "대상 미설정"}
              </code>
              <div className="opActions">
                <a className="button" href={"#execute/" + a.id}>
                  테스트
                </a>
                <button popoverTarget={menu} aria-label={a.name + " 관리"}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    {[5, 12, 19].map((x) => (
                      <circle
                        key={x}
                        cx={x}
                        cy="12"
                        r="1"
                        fill="currentColor"
                      />
                    ))}
                  </svg>
                </button>
                <div id={menu} className="apiMenu" popover="auto">
                  <a href={"#edit/" + a.id}>수정</a>
                  <button
                    onClick={(ev) => {
                      ev.currentTarget.parentElement?.hidePopover();
                      remove(a);
                      fail("");
                    }}
                  >
                    삭제
                  </button>
                </div>
              </div>
            </div>
          );
        })}
        {!filtered.length && (
          <Empty>
            {term ? "검색 결과가 없습니다." : "등록한 API가 없습니다."}
          </Empty>
        )}
        {pages > 1 && (
          <div className="projectFoot">
            <span>
              {page * capacity + 1}–
              {Math.min(filtered.length, (page + 1) * capacity)} /{" "}
              {filtered.length}개
            </span>
            <RecordPager page={page} pages={pages} go={set} />
          </div>
        )}
      </div>
      {deleting && (
        <Dialog title="API 삭제" busy={busy} close={() => remove(undefined)}>
          <p>{deleting.name} API를 삭제할까요? 테스트 기록은 유지됩니다.</p>
          {error && <div role="alert">{error}</div>}
          <footer>
            <button disabled={busy} onClick={() => remove(undefined)}>
              취소
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={async () => {
                wait(true);
                try {
                  await request("apis/" + deleting.id, "DELETE");
                  removed(deleting);
                  remove(undefined);
                } catch (err) {
                  fail((err as Error).message);
                } finally {
                  wait(false);
                }
              }}
            >
              삭제
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}
