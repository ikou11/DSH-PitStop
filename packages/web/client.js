window.__ModuleLoader__.load({
  id: "dsh-pitstop",
  factory(require) {
    const { createElement: h, useState, useEffect } = require("react");
    const button = (label, onClick) =>
      h(
        "button",
        {
          type: "button",
          onClick,
          style: {
            border: "1px solid currentColor",
            borderRadius: 7,
            padding: "5px 10px",
            cursor: "pointer",
          },
        },
        label,
      );
    return {
      inject: ["slots", "remote", "remote.pluginManager"],
      apply(ctx) {
        function Overview({ view }) {
          const [data, setData] = useState(null),
            [error, setError] = useState(false),
            [query, setQuery] = useState(""),
            [tab, setTab] = useState("概览"),
            [revision, refresh] = useState(0);
          useEffect(() => {
            if (view === "summary") return;
            let active = true;
            setError(false);
            Promise.all([
              ctx.remote.pluginManager.listBundles({}),
              ctx.remote.pluginManager.listPlugins(),
              fetch("/pitstop/diagnostics").then((r) => r.json()),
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
                setData({
                  ...response.report,
                  history: response.history,
                  rows,
                });
              })
              .catch(() => {
                if (active) setError(true);
              });
            return () => {
              active = false;
            };
          }, [revision, view]);
          if (view === "summary")
            return h("span", null, "DSH-PitStop · 插件诊断与恢复");
          if (error)
            return h(
              "p",
              null,
              "读取失败 ",
              button("重试", () => refresh(revision + 1)),
            );
          if (!data) return h("p", null, "加载中…");
          const rowStyle = {
            padding: "12px 0",
            borderBottom: "1px solid #8884",
            overflowWrap: "anywhere",
          };
          return h(
            "section",
            { "data-testid": "pitstop-overview", style: { padding: 14 } },
            h("h2", null, "DSH-PitStop"),
            h(
              "p",
              null,
              "web · ",
              data.host,
              " · ",
              new Date(data.capturedAt).toLocaleTimeString(),
            ),
            h(
              "div",
              {
                style: {
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 6,
                  margin: "12px 0",
                },
              },
              ...["概览", "异常", "依赖关系", "历史"].map((t) =>
                h(
                  "button",
                  {
                    key: t,
                    type: "button",
                    "aria-pressed": tab === t,
                    onClick: () => setTab(t),
                    style: {
                      fontWeight: tab === t ? 700 : 400,
                      padding: 6,
                      cursor: "pointer",
                    },
                  },
                  t,
                ),
              ),
              button("刷新", () => refresh(revision + 1)),
            ),
            tab === "概览"
              ? h(
                  "div",
                  null,
                  h("input", {
                    placeholder: "搜索插件",
                    value: query,
                    onChange: (e) => setQuery(e.target.value),
                    style: {
                      padding: 6,
                      border: "1px solid #8888",
                      borderRadius: 6,
                    },
                  }),
                  data.rows
                    .filter((row) =>
                      row.id.toLowerCase().includes(query.toLowerCase()),
                    )
                    .map((row) =>
                      h(
                        "div",
                        { key: row.id, style: rowStyle },
                        h("strong", null, row.id),
                        " · ",
                        row.version || "—",
                        h(
                          "div",
                          null,
                          row.source,
                          " · ",
                          row.enabled ? "已启用" : "未启用",
                          " · ",
                          [
                            ...new Set(
                              row.entries.map((p) => p.fiberPhase || "未知"),
                            ),
                          ].join(", ") || "未知",
                        ),
                      ),
                    ),
                )
              : tab === "异常"
                ? data.findings.length
                  ? data.findings.map((f, i) =>
                      h(
                        "p",
                        { key: i, style: rowStyle },
                        f.pluginId,
                        " · ",
                        f.ruleId,
                        " · ",
                        f.expected,
                        " → ",
                        f.observed,
                      ),
                    )
                  : "暂无异常"
                : tab === "依赖关系"
                  ? data.edges.length
                    ? data.edges.map((e, i) =>
                        h(
                          "div",
                          { key: i, style: rowStyle },
                          button(e.from, () => {
                            setQuery(e.from);
                            setTab("概览");
                          }),
                          " → ",
                          button(e.to, () => {
                            setQuery(e.to);
                            setTab("概览");
                          }),
                          " · ",
                          e.kind,
                          " · ",
                          e.status,
                        ),
                      )
                    : "暂无依赖"
                  : data.history.map((s) =>
                      h(
                        "div",
                        { key: s.id, style: rowStyle },
                        s.at,
                        " · ",
                        s.reason,
                        " · ",
                        s.checks,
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
