(function () {
  "use strict";

  var PALETTE = ["#3b82f6", "#22c55e", "#f97316", "#a855f7", "#ef4444", "#9ca3af", "#06b6d4", "#eab308"];

  function fmtDuration(sec) {
    sec = Math.round(sec || 0);
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var parts = [];
    if (h) parts.push(h + "h");
    if (m) parts.push(m + "m");
    if (s || !parts.length) parts.push(s + "s");
    return parts.join(" ");
  }

  /* 数字滚动动效 */
  function animateNumber(el, target, formatter, duration) {
    duration = duration || 900;
    var start = performance.now();
    function tick(now) {
      var p = Math.min(1, (now - start) / duration);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = formatter(target * eased);
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = formatter(target);
    }
    requestAnimationFrame(tick);
  }

  function initChart(id) {
    var el = document.getElementById(id);
    if (!el || typeof echarts === "undefined") return null;
    var chart = echarts.init(el);
    window.addEventListener("resize", function () { chart.resize(); });
    return chart;
  }

  function pieOption(title, data, donut) {
    if (!data.length || data.every(function (d) { return !d.count; })) {
      return {
        title: { text: "暂无数据", left: "center", top: "middle", textStyle: { color: "#9ca3af", fontSize: 13, fontWeight: 400 } },
      };
    }
    return {
      color: PALETTE,
      tooltip: { trigger: "item", formatter: "{b}: {c} ({d}%)" },
      legend: { bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 11 } },
      series: [{
        type: "pie",
        radius: donut ? ["42%", "68%"] : "68%",
        center: ["50%", "44%"],
        avoidLabelOverlap: true,
        itemStyle: { borderRadius: donut ? 4 : 0, borderColor: "#fff", borderWidth: 2 },
        label: { show: false },
        emphasis: { scale: true, scaleSize: 6 },
        data: data.map(function (d) { return { name: d.name, value: d.count }; }),
      }],
    };
  }

  function barOption(data) {
    if (!data.length) {
      return {
        title: { text: "暂无数据", left: "center", top: "middle", textStyle: { color: "#9ca3af", fontSize: 13, fontWeight: 400 } },
      };
    }
    return {
      color: ["#3b82f6"],
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 42, right: 16, top: 24, bottom: 44 },
      xAxis: {
        type: "category",
        data: data.map(function (d) { return d.name; }),
        axisLabel: { interval: 0, rotate: 24, fontSize: 10, color: "#6b7280" },
      },
      yAxis: { type: "value", minInterval: 1, splitLine: { lineStyle: { color: "#eef1f6" } }, axisLabel: { fontSize: 10, color: "#6b7280" } },
      series: [{
        type: "bar",
        barMaxWidth: 26,
        data: data.map(function (d) { return d.count; }),
        itemStyle: { borderRadius: [4, 4, 0, 0] },
        animationDuration: 900,
        animationEasing: "cubicOut",
      }],
    };
  }

  function lineOption(seriesDefs, dates) {
    return {
      color: seriesDefs.map(function (s) { return s.color; }),
      tooltip: { trigger: "axis" },
      legend: { bottom: 0, icon: "circle", itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 11 } },
      grid: { left: 42, right: 16, top: 20, bottom: 42 },
      xAxis: { type: "category", boundaryGap: false, data: dates, axisLabel: { fontSize: 10, color: "#6b7280" } },
      yAxis: { type: "value", minInterval: 1, splitLine: { lineStyle: { color: "#eef1f6" } }, axisLabel: { fontSize: 10, color: "#6b7280" } },
      series: seriesDefs.map(function (s) {
        return {
          name: s.name,
          type: "line",
          smooth: true,
          symbol: "circle",
          symbolSize: 5,
          showSymbol: false,
          areaStyle: s.area ? { opacity: 0.12 } : undefined,
          data: s.values,
          animationDuration: 1100,
          animationEasing: "cubicOut",
        };
      }),
    };
  }

  async function loadDashboard() {
    try {
      var data = await (await fetch("/api/dashboard", { credentials: "same-origin" })).json();
      if (data.error) return;
      var s = data.stats || {};
      var c = data.charts || {};

      // 统计卡：滚动动效
      animateNumber(document.getElementById("stat-total"), s.total_files || 0, function (v) { return Math.round(v) + " items"; });
      animateNumber(document.getElementById("stat-duration"), s.total_duration_s || 0, function (v) { return fmtDuration(v); });
      animateNumber(document.getElementById("stat-labeled"), s.labeled_count || 0, function (v) { return Math.round(v) + " items"; });
      animateNumber(document.getElementById("stat-label-duration"), s.labeled_duration_s || 0, function (v) { return fmtDuration(v); });

      // 分布图
      var ch1 = initChart("chart-project-dist");
      if (ch1) ch1.setOption(barOption(c.project_dist || []));
      var ch2 = initChart("chart-collect-status");
      if (ch2) ch2.setOption(pieOption("", c.collect_status || [], true));
      var ch3 = initChart("chart-label-status");
      if (ch3) ch3.setOption(pieOption("", c.label_status || [], true));
      var ch4 = initChart("chart-qc-result");
      if (ch4) ch4.setOption(pieOption("", c.qc_result || [], true));

      // 趋势图
      var dates = (c.data_growth || []).map(function (d) { return d.date; });
      var ch5 = initChart("chart-data-growth");
      if (ch5) {
        ch5.setOption(lineOption(
          [{ name: "数据量", color: "#3b82f6", area: true, values: (c.data_growth || []).map(function (d) { return d.count; }) }],
          dates
        ));
      }
      var ch6 = initChart("chart-qc-trend");
      if (ch6) {
        ch6.setOption(lineOption([
          { name: "质检通过", color: "#22c55e", values: (c.qc_trend || []).map(function (d) { return d.pass; }) },
          { name: "质检不通过", color: "#ef4444", values: (c.qc_trend || []).map(function (d) { return d.fail; }) },
        ], dates));
      }
      var ch7 = initChart("chart-label-growth");
      if (ch7) {
        ch7.setOption(lineOption(
          [{ name: "标注量", color: "#22c55e", area: true, values: (c.label_growth || []).map(function (d) { return d.count; }) }],
          dates
        ));
      }
      var ch8 = initChart("chart-label-quality");
      if (ch8) {
        ch8.setOption(lineOption([
          { name: "合格", color: "#22c55e", values: (c.label_quality_trend || []).map(function (d) { return d.pass; }) },
          { name: "不合格", color: "#ef4444", values: (c.label_quality_trend || []).map(function (d) { return d.fail; }) },
        ], dates));
      }
    } catch (err) {
      /* 加载失败保持占位 */
    }
  }

  loadDashboard();
})();
