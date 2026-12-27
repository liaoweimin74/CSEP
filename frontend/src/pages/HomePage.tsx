import { Card, Col, Row, Statistic } from "antd";
import {
  BankOutlined,
  RiseOutlined,
  TeamOutlined,
  TrophyOutlined,
} from "@ant-design/icons";
import { useEffect, useRef } from "react";
import { Chart, registerables } from "chart.js";

Chart.register(...registerables);

/** P00 门户首页：hero + 统计卡片 + Chart.js 趋势图（数据接入后端后替换 mock）。 */
export function HomePage() {
  const chartRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!chartRef.current) return;
    const chart = new Chart(chartRef.current, {
      type: "bar",
      data: {
        labels: ["计算机", "机械", "电气", "经管", "材料", "外语"],
        datasets: [
          {
            label: "本周岗位数",
            data: [320, 210, 180, 160, 90, 70],
            backgroundColor: "#0369a1",
            borderRadius: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
      },
    });
    return () => chart.destroy();
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card
        style={{
          background: "linear-gradient(135deg, #e0f2fe 0%, #f8fafc 100%)",
          border: "1px solid #0369a1",
        }}
      >
        <h1 style={{ margin: 0, color: "#0c4a6e" }}>让每一位毕业生，遇见合适的机会</h1>
        <p style={{ color: "#475569", marginTop: 8 }}>
          学生展示自我、企业发布招聘、平台合规汇聚权威岗位，智能匹配让求职更高效。
        </p>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={12} lg={6}>
          <Card>
            <Statistic title="在校学生" value={2846} prefix={<TeamOutlined />} />
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card>
            <Statistic title="入驻企业" value={312} prefix={<BankOutlined />} />
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card>
            <Statistic title="在招岗位" value={1037} prefix={<RiseOutlined />} />
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card>
            <Statistic title="成功匹配" value={5621} prefix={<TrophyOutlined />} />
          </Card>
        </Col>
      </Row>

      <Card title="近期招聘岗位（按专业分布）">
        <div style={{ position: "relative", height: 260 }}>
          <canvas ref={chartRef} />
        </div>
      </Card>
    </div>
  );
}
