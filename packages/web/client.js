window.__ModuleLoader__.load({
  id: "dsh-pitstop",
  factory(require) {
    const { createElement: h, useEffect, useState, useRef } = require("react");
    const endpoint = "/pitstop/diagnostics";
    const style = `
 .pitstop {--line:#8884;--tint:#71809610;--accent:#126f60;--soft:#10978214;color:inherit;line-height:1.5;font-size:13px;container-type:inline-size;overflow-wrap:anywhere;padding:14px 4px; text-align:left}
 .pitstop[data-theme=dark]{color-scheme:dark;--accent:#70debd;--soft:#70debd17;background:#1c2026;color:#e7ecf3;border-radius:12px;padding:16px}
 .pitstop[data-theme=light]{background:#fff;color:#232d38;border-radius:12px;padding:16px}
 .pitstop *{box-sizing:border-box}
 .pitstop a{color:var(--accent);font-weight:600;text-underline-offset:3px}
 .pitstop h2{font-size:21px;font-weight:650;letter-spacing:-.6px;margin:0}
 .pitstop h3{font-size:14px;margin:4px 0;font-weight:600}
 .pitstop p{margin:6px 0}
 .pitstop .ps-line{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
 .pitstop .ps-row{padding:12px 0;border-bottom:1px solid var(--line)}
 .pitstop small{font-size:12px;opacity:.76}
 .pitstop button,.pitstop input,.pitstop select{font:inherit;border-radius:7px;padding:6px 10px;border:1px solid var(--line);background:transparent;color:inherit;max-width:100%}
 .pitstop button{cursor:pointer}
 .pitstop button:hover,.pitstop button[aria-pressed=true]{background:var(--soft);color:var(--accent);border-color:var(--accent)}
 .pitstop button:disabled{opacity:.42;cursor:default}
 .pitstop .ps-card{background:var(--tint);border:1px solid var(--line);border-radius:12px;padding:13px;margin:12px 0}
 .pitstop .ps-count{flex:1;min-width:72px;padding:4px 8px;border-left:2px solid var(--line)}
 .pitstop .ps-count b{display:block;font-size:21px;font-variant-numeric:tabular-nums}
 .pitstop .ps-count:first-child{border-color:var(--accent)}
 .pitstop .ps-tabs{padding:12px 0;display:flex;gap:4px;flex-wrap:wrap}
 .pitstop .ps-tabs button{border-color:transparent;font-weight:550}
 .pitstop .ps-tabs button[aria-pressed=true]{background:var(--soft);color:var(--accent)}
 .pitstop pre{white-space:pre-wrap;word-break:break-all;max-height:270px;overflow:auto;font-size:12px}
 .pitstop code{font-size:12px}
 .pitstop .ps-main{background:#176e60;color:white}
 .pitstop summary{cursor:pointer}
 .pitstop dialog{position:fixed;inset:0;margin:auto;background:Canvas;color:CanvasText;width:min(460px,90vw);padding:22px;border:1px solid var(--line);border-radius:16px}
 .pitstop dialog::backdrop{background:#0007}
 .pitstop :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
 @container(max-width:400px){.pitstop .ps-row{padding:10px 0}.pitstop button{padding:6px 7px}}
 `;
    return {
      inject: ["slots", "remote", "remote.pluginManager"],
      apply(ctx) {
        function Overview({ view }) {
          const [data, set] = useState(null),
            [error, fail] = useState(false),
            [query, filter] = useState(""),
            [tab, select] = useState(0),
            [revision, refresh] = useState(0);
          const [en, language] = useState(
              () => localStorage.getItem("pitstop.language") === "en",
            ),
            [dark, theme] = useState(() =>
              localStorage.getItem("pitstop.theme")
                ? localStorage.getItem("pitstop.theme") === "dark"
                : matchMedia("(prefers-color-scheme:dark)").matches,
            );
          const [ask, confirm] = useState(null),
            [busy, wait] = useState(false),
            [critical, checks] = useState(""),
            [record, display] = useState(null),
            [version, choose] = useState({}),
            [target, pick] = useState("");
          const dialog = useRef(null);
          const t = (zh, eng) => (en ? eng : zh);
          const labels = {
            baseline: "原始环境",
            candidate: "候选环境",
            runtime: "运行状态",
            active: "运行中",
            host: "内置",
            archive: "本地归档",
            local: "本地目录",
            link: "链接",
            unknown: "未知",
            dependency: "包依赖",
            service: "服务依赖",

            selection: "启用记录",
            compatibility: "版本要求",
            package: "安装状态",
            simulate: "升级预演",
            bisect: "启动故障定位",
            pending: "待确认",
            pass: "通过",
            fail: "失败",
            regression: "发现回归",
            running: "执行中",
            cancelled: "已取消",
            failed: "失败",
            done: "已完成",
            disable: "禁用",
            enable: "启用",
            lock: "锁定",
            unlock: "解锁",
            repair: "修复",
            update: "更新",
            restore: "恢复",
            applied: "已应用",
            restored: "已恢复",
            manual: "手动快照",
            "static-only": "已静态检查",
            "static-fail": "静态检查失败",
            "runtime-pass": "已验证运行",
            confirmed: "已复现",
            combination: "疑似组合冲突",
            unstable: "不稳定",
            "not-reproduced": "未复现",
            "base-failure": "基础环境异常",
            inconclusive: "证据不足",
            multiple: "多个故障",
            "different-failure": "故障签名不同",
          };
          const label = (k) =>
            !en && Object.hasOwn(labels, k) ? labels[k] : k;
          const line = (...children) =>
            h("div", { className: "ps-line" }, ...children);
          const card = (...children) =>
            h("div", { className: "ps-card" }, ...children);
          const btn = (label, onClick, props = {}) =>
            h("button", { type: "button", onClick, ...props }, label);
          const muted = (text) => h("small", null, text);
          const field = (label, value, onChange) =>
            h("input", {
              "aria-label": label,
              placeholder: label,
              value,
              onChange: (e) => onChange(e.target.value),
            });
          const row = (key, ...children) =>
            h("div", { key, className: "ps-row" }, ...children);
          const dataBlock = (value) =>
            h("pre", null, JSON.stringify(value, null, 2));
          const reload = () => refresh((i) => i + 1);
          useEffect(() => {
            if (view === "summary") return;
            let active = true;
            Promise.all([
              ctx.remote.pluginManager.listBundles({}),
              ctx.remote.pluginManager.listPlugins(),
              fetch(endpoint, { cache: "no-store" }).then((r) => r.json()),
            ])
              .then(([bundles, plugins, response]) => {
                if (!active) return;
                if (!bundles.ok || !plugins.ok || !response.report)
                  throw Error();
                const rows = response.report.rows.map((row) => {
                  const bundle = bundles.value.find((b) => b.name === row.id);
                  const entries = plugins.value.filter((p) =>
                    bundle?.rows?.some(
                      (r) => r.entryId && r.entryId === p.entryId,
                    ),
                  );
                  return {
                    ...row,
                    entries,
                    version: bundle?.version || row.version,
                  };
                });
                const runtimeFindings = rows
                  .filter((r) =>
                    r.entries.some((p) => p.fiberPhase === "failed"),
                  )
                  .map((r) => ({
                    pluginId: r.id,
                    ruleId: "runtime",
                    expected: "active",
                    observed: "failed",
                    status: "fail",
                  }));
                set({
                  ...response,
                  ...response.report,
                  rows,
                  findings: [...response.report.findings, ...runtimeFindings],
                });
                fail(false);
              })
              .catch(() => {
                if (active) fail(true);
              });
            return () => {
              active = false;
            };
          }, [revision, view]);
          useEffect(() => {
            if (ask) dialog.current?.showModal();
          }, [ask]);
          useEffect(() => {
            if (data?.job?.phase !== "running") return;
            const timer = setInterval(reload, 1600);
            return () => clearInterval(timer);
          }, [data?.job?.phase]);
          if (view === "summary") return h("span", null, "DSH-PitStop");
          if (!data)
            return error
              ? btn(t("读取失败 · 重试", "Retry connection"), reload)
              : h("p", null, "DSH-PitStop …");
          const running = data.job?.phase === "running";
          const submit = async (input) => {
            wait(true);
            confirm(null);
            try {
              const res = await fetch(endpoint, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-Pitstop-Confirm": data.nonce,
                },
                body: JSON.stringify(input),
              });
              if (!res.ok) throw Error();
              select(input.op === "snapshot" ? 4 : 3);
              display(null);
              reload();
            } catch {
              fail(true);
            } finally {
              wait(false);
            }
          };
          const operation = (label, input) =>
            btn(label, () => confirm({ label, input }), {
              disabled: busy || running,
            });
          const show = async (id) => {
            try {
              const res = await fetch(
                endpoint + "?run=" + encodeURIComponent(id),
              );
              if (!res.ok) throw Error();
              display(await res.json());
            } catch {
              fail(true);
            }
          };
          const detail = (id) => {
            filter(id);
            select(0);
          };
          const count = (label, n) =>
            h("div", { className: "ps-count" }, muted(label), h("b", null, n));
          const tabs = [
            t("概览", "Overview"),
            t("异常", "Issues"),
            t("依赖关系", "Dependencies"),
            t("升级与救援", "Operations"),
            t("历史", "History"),
          ];
          const empty = t("暂无记录", "No records");
          const matches = data.rows.filter((r) =>
            r.id.toLowerCase().includes(query.trim().toLowerCase()),
          );
          const phases = {
            active: t("运行中", "Active"),
            failed: t("失败", "Failed"),
            pending: t("等待中", "Pending"),
            loading: t("加载中", "Loading"),
            unloading: t("卸载中", "Unloading"),
          };
          const describe = (obj) =>
            obj &&
            h(
              "div",
              null,
              ...Object.entries({
                added: t("新增工具", "Added"),
                removed: t("移除工具", "Removed"),
                tightened: t("参数收紧", "Stricter arguments"),
                changed: t("签名变化", "Changed"),
                missing: t("缺少关键工具", "Missing critical tools"),
              }).map(([k, l]) =>
                obj[k]?.length
                  ? h(
                      "p",
                      { key: k },
                      h("strong", null, l + " · "),
                      obj[k].join(", "),
                    )
                  : null,
              ),
            );
          const title = h(
            "div",
            { style: { flex: 1 } },
            h("h2", null, "DSH-PitStop"),
            muted(
              "web / " +
                data.host +
                " · " +
                new Date(data.capturedAt).toLocaleTimeString(),
            ),
          );
          const command = (id) =>
            "dsh-pitstop apply --profile web --trusted --stopped --plan " +
            id +
            " --confirm " +
            id;
          return h(
            "section",
            {
              className: "pitstop",
              "data-testid": "pitstop-overview",
              "data-theme": dark ? "dark" : "light",
            },
            h("style", null, style),
            line(
              title,
              btn(en ? "中文" : "EN", () => {
                localStorage.setItem("pitstop.language", en ? "zh" : "en");
                language(!en);
              }),
              btn(dark ? t("浅色", "Light") : t("深色", "Dark"), () => {
                localStorage.setItem("pitstop.theme", dark ? "light" : "dark");
                theme(!dark);
              }),
              btn(t("刷新", "Refresh"), reload),
            ),
            card(
              line(
                count(t("清单", "Packages"), data.rows.length),
                count(
                  t("已启用", "Enabled"),
                  data.rows.filter((r) => r.enabled).length,
                ),
                count(t("待处理", "Findings"), data.findings.length),
                count(t("快照", "Snapshots"), data.history.length),
              ),
            ),
            data.pending &&
              card(
                t(
                  "检测到未完成的变更，停服后从 CLI 恢复。",
                  "Unfinished change. Stop Web and recover using the CLI.",
                ),
              ),
            error &&
              h(
                "p",
                { role: "alert" },
                t(
                  "操作未完成，请检查授权、锁和依赖状态。",
                  "Operation failed. Check permissions, locks and dependencies.",
                ),
              ),
            data.job &&
              card(
                line(
                  h("b", null, label(data.job.op)),
                  h("span", { role: "status" }, label(data.job.phase)),
                  running &&
                    muted(
                      label(data.job.message)?.replace(
                        /^trial /,
                        t("试启 #", "Trial #"),
                      ),
                    ),
                  muted(new Date(data.job.startedAt).toLocaleTimeString()),
                  running &&
                    btn(t("取消任务", "Cancel job"), () =>
                      submit({ op: "cancel" }),
                    ),
                ),
                running && h("progress", { "aria-label": data.job.op }),
              ),
            h(
              "nav",
              { className: "ps-tabs" },
              tabs.map((label, i) =>
                btn(label, () => select(i), {
                  key: i,
                  "aria-pressed": i === tab,
                }),
              ),
            ),
            tab === 0 &&
              h(
                "div",
                null,
                line(
                  field(t("搜索插件", "Search packages"), query, filter),
                  operation(t("创建快照", "Snapshot"), { op: "snapshot" }),
                ),
                matches.length
                  ? matches.map((r) =>
                      row(
                        r.id,
                        h("h3", null, r.id),
                        line(
                          h("code", null, r.version || "—"),
                          muted(label(r.source)),
                          r.enabled
                            ? t("已启用", "Enabled")
                            : t("未启用", "Not enabled"),
                          muted(
                            [
                              ...new Set(
                                r.entries
                                  .map((p) => phases[p.fiberPhase])
                                  .filter(Boolean),
                              ),
                            ].join(", ") || t("未验证", "Unverified"),
                          ),
                        ),
                        query &&
                          r.affected?.length > 0 &&
                          h(
                            "p",
                            null,
                            t("受影响的包", "Affected packages"),
                            " · ",
                            r.affected.join(", "),
                          ),
                        query &&
                          r.compatibility &&
                          muted(
                            t("宿主版本要求", "Host range") +
                              " · " +
                              (r.compatibility.requirements.join(" & ") ||
                                "—") +
                              " · " +
                              label(r.compatibility.status),
                          ),
                        r.kind === "bundle" &&
                          r.declared &&
                          h(
                            "details",
                            null,
                            h("summary", null, t("管理", "Manage")),
                            line(
                              operation(
                                r.enabled
                                  ? t("禁用", "Disable")
                                  : t("启用", "Enable"),
                                {
                                  op: "plan",
                                  id: r.enabled ? "disable" : "enable",
                                  name: r.id,
                                },
                              ),
                              operation(t("锁定", "Pin"), {
                                op: "plan",
                                id: "lock",
                                name: r.id,
                              }),
                              operation(t("解锁", "Unpin"), {
                                op: "plan",
                                id: "unlock",
                                name: r.id,
                              }),
                            ),
                            r.source === "npm"
                              ? line(
                                  field("1.2.3", version[r.id] || "", (v) =>
                                    choose({ ...version, [r.id]: v }),
                                  ),
                                  operation(t("指定版本", "Set version"), {
                                    op: "plan",
                                    id: "update",
                                    name: r.id,
                                    version: version[r.id],
                                  }),
                                )
                              : muted(
                                  t(
                                    "本地归档或 Git 来源请通过 CLI 指定。",
                                    "Select local or Git sources in the CLI.",
                                  ),
                                ),
                          ),
                      ),
                    )
                  : h("p", null, empty),
              ),
            tab === 1 &&
              h(
                "div",
                null,
                data.findings.length
                  ? data.findings.map((f, i) =>
                      row(
                        i,
                        btn(f.pluginId, () => detail(f.pluginId)),
                        h(
                          "p",
                          null,
                          label(f.ruleId),
                          " · ",
                          label(f.status),
                          " · ",
                          label(f.expected),
                          " → ",
                          label(f.observed),
                        ),
                      ),
                    )
                  : h("p", null, empty),
                operation(t("按锁文件修复", "Repair from lockfile"), {
                  op: "plan",
                  id: "repair",
                }),
              ),
            tab === 2 &&
              h(
                "div",
                null,
                muted(
                  t(
                    "使用者 → 提供者 · 服务来自声明",
                    "Consumer → provider · declared services",
                  ),
                ),
                data.edges.length
                  ? data.edges.map((e, i) =>
                      row(
                        i,
                        line(
                          btn(e.from, () => detail(e.from)),
                          "→",
                          btn(e.to, () => detail(e.to)),
                        ),
                        muted(
                          e.kind === "candidate"
                            ? t("待核实", "candidate")
                            : label(e.kind) + " · " + label(e.status),
                        ),
                      ),
                    )
                  : h("p", null, empty),
              ),
            tab === 3 &&
              h(
                "div",
                null,
                line(
                  field(
                    t("关键工具，逗号分隔", "Critical tools, comma separated"),
                    critical,
                    checks,
                  ),
                  operation(t("定位启动故障", "Diagnose startup"), {
                    op: "bisect",
                  }),
                ),
                h(
                  "p",
                  null,
                  muted(
                    t(
                      "执行可信副本。副本可访问本机文件与网络。",
                      "Trusted copies may access files and the network.",
                    ),
                  ),
                ),
                !data.runs.length && h("p", null, empty),
                data.runs.map((r) =>
                  row(
                    r.id,
                    h(
                      "b",
                      null,
                      r.actions
                        .map((a) =>
                          [label(a.kind), a.name, label(a.target)]
                            .filter(Boolean)
                            .join(" "),
                        )
                        .join(", ") || t("启动检查", "Startup check"),
                    ),
                    h(
                      "p",
                      null,
                      muted(
                        new Date(r.at).toLocaleString() +
                          " · " +
                          label(r.status) +
                          (r.decision ? " · " + label(r.decision) : ""),
                      ),
                    ),
                    line(
                      btn(t("详情", "Details"), () => show(r.id)),
                      r.status === "pending" &&
                        r.expires > Date.now() &&
                        operation(t("预演", "Simulate"), {
                          op: "simulate",
                          id: r.id,
                          critical: critical
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        }),
                    ),
                    record?.id === r.id &&
                      card(
                        line(
                          ...["json", "markdown"].map((fmt) =>
                            h(
                              "a",
                              {
                                key: fmt,
                                download:
                                  "pitstop." + (fmt === "json" ? "json" : "md"),
                                href:
                                  endpoint + "?run=" + r.id + "&format=" + fmt,
                              },
                              fmt.toUpperCase(),
                            ),
                          ),
                        ),
                        r.decision === "pass" &&
                          r.status === "pending" &&
                          r.expires > Date.now() &&
                          h(
                            "div",
                            null,
                            h(
                              "p",
                              null,
                              t(
                                "已通过预演，尚未写入。核对计划后停止 Web，在同一 DSH_HOME 运行。",
                                "Preview passed. Stop Web and run with the same DSH_HOME.",
                              ),
                            ),
                            h("pre", null, command(r.id)),
                          ),
                        record.report?.before &&
                          h(
                            "p",
                            null,
                            t("启动和加载", "Startup and load"),
                            " · ",
                            label(record.report.before.status),
                            " → ",
                            label(record.report.after.status),
                            " · ",
                            record.report.after.elapsed,
                            " ms",
                          ),
                        describe(record.report?.diff),
                        record.report?.attempts &&
                          h(
                            "p",
                            null,
                            t("尝试次数", "Attempts"),
                            " · ",
                            record.report.attempts.length,
                            " · ",
                            record.report.candidate ||
                              label(record.report.reason),
                          ),
                        record.report?.after?.ping &&
                          h(
                            "p",
                            null,
                            "fixture_ping · ",
                            label(record.report.after.ping),
                          ),
                        record.report?.coverage?.length > 0 &&
                          h("p", null, record.report.coverage.join(", ")),
                        h(
                          "details",
                          null,
                          h("summary", null, t("完整记录", "Full record")),
                          dataBlock(record),
                        ),
                      ),
                  ),
                ),
              ),
            tab === 4 &&
              h(
                "div",
                null,
                field(
                  t(
                    "仅恢复指定包，留空恢复整组",
                    "One package, blank for full restore",
                  ),
                  target,
                  pick,
                ),
                data.history.length
                  ? data.history.map((s) =>
                      row(
                        s.id,
                        h("b", null, new Date(s.at).toLocaleString()),
                        h("p", null, label(s.reason), " · ", label(s.checks)),
                        operation(t("准备恢复", "Prepare restore"), {
                          op: "restore",
                          id: s.id,
                          name: target.trim() || undefined,
                        }),
                      ),
                    )
                  : h("p", null, empty),
              ),
            ask &&
              h(
                "dialog",
                {
                  ref: dialog,
                  onCancel: () => confirm(null),
                  "aria-label": ask.label,
                },
                h("h3", null, ask.label + " · web"),
                h(
                  "p",
                  null,
                  ask.input.name || ask.input.id || label(ask.input.op),
                  " ",
                  ask.input.version || "",
                ),
                ask.input.critical?.length > 0 &&
                  h(
                    "p",
                    null,
                    t("关键工具", "Critical tools"),
                    " · ",
                    ask.input.critical.join(", "),
                  ),
                h(
                  "p",
                  null,
                  t(
                    "只处理可信插件。准备计划可能下载依赖，预演会运行插件。实际应用需停服并通过 CLI 确认，恢复不覆盖外部数据库。",
                    "Trusted plugins only. Planning may fetch packages. Simulation runs code. Applying requires stopping Web and CLI confirmation. External data cannot be restored.",
                  ),
                ),
                line(
                  btn(t("取消", "Cancel"), () => confirm(null)),
                  btn(t("确认", "Confirm"), () => submit(ask.input), {
                    className: "ps-main",
                  }),
                ),
              ),
          );
        }
        ctx.slots.inject("plugins.bundle.config", () =>
          ctx.slots.register(
            { name: "plugins.bundle.config", key: "dsh-pitstop" },
            Overview,
          ),
        );
      },
    };
  },
});
