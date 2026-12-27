import { useCallback, useEffect, useMemo, useState } from "react";
import {
  App,
  Button,
  Card,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  ImportOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import {
  DEGREE_LABELS,
  DESTINATION_LABELS,
  TRAINING_STAGE_LABELS,
  confirmImport,
  createEmploymentRecord,
  deleteEmploymentRecord,
  fetchEmploymentRecords,
  fetchTemplateUrl,
  previewImport,
  updateEmploymentRecord,
} from "../../api/analytics";
import type { EmploymentRecordItem, EmploymentRecordList, EmploymentRecordPayload, ImportPreviewReport } from "../../api/analytics";

const { Text } = Typography;

const DESTINATION_OPTIONS = Object.entries(DESTINATION_LABELS).map(([value, label]) => ({ value, label }));
const DEGREE_OPTIONS = Object.entries(DEGREE_LABELS).map(([value, label]) => ({ value, label }));
const STAGE_OPTIONS = Object.entries(TRAINING_STAGE_LABELS).map(([value, label]) => ({ value, label }));

/**
 * P46 历届就业数据管理（就业办，对应原型 #admin-employment-data）：
 * - F11-01 模板下载（CSV/Excel）；F11-02 批量导入（预览报告 → 确认入库）；
 * - F11-03 手工补录；F11-04 记录筛选/编辑/删除。
 * 姓名/学号密文存储，明细仅就业办/系统管理员可见。
 */
export function AdminEmploymentDataPage() {
  const [data, setData] = useState<EmploymentRecordList>({ total: 0, page: 1, pageSize: 20, items: [] });
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [filterYear, setFilterYear] = useState<number | undefined>();
  const [filterCollege, setFilterCollege] = useState<string>();
  const [filterMajor, setFilterMajor] = useState<string>();
  const [filterDestination, setFilterDestination] = useState<string>();

  // 导入流程
  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<ImportPreviewReport | null>(null);
  const [confirming, setConfirming] = useState(false);

  // 手工补录/编辑
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<EmploymentRecordItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<EmploymentRecordPayload>();
  const { message, modal } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchEmploymentRecords({
        graduationYear: filterYear,
        college: filterCollege || undefined,
        major: filterMajor || undefined,
        destinationType: filterDestination || undefined,
        page,
        pageSize,
      });
      setData(res);
    } catch {
      // 错误提示由 axios 拦截器统一弹出
    } finally {
      setLoading(false);
    }
  }, [filterYear, filterCollege, filterMajor, filterDestination, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);

  const openEditor = (record: EmploymentRecordItem | null) => {
    setEditing(record);
    setEditorOpen(true);
    if (record) {
      form.setFieldsValue({
        graduationYear: record.graduationYear,
        studentNo: record.studentNo,
        name: record.name,
        major: record.major,
        college: record.college ?? undefined,
        degree: record.degree,
        trainingStage: record.trainingStage ?? undefined,
        destinationType: record.destinationType,
        employer: record.employer ?? undefined,
        jobTitle: record.jobTitle ?? undefined,
        city: record.city ?? undefined,
        industry: record.industry ?? undefined,
        orgNature: record.orgNature ?? undefined,
        salaryMin: record.salaryMin ?? undefined,
        salaryMax: record.salaryMax ?? undefined,
      });
    } else {
      form.resetFields();
    }
  };

  const saveRecord = async () => {
    const payload = await form.validateFields();
    setSaving(true);
    try {
      if (editing) {
        await updateEmploymentRecord(editing.id, payload);
        message.success("记录已更新");
      } else {
        await createEmploymentRecord(payload);
        message.success("补录成功");
      }
      setEditorOpen(false);
      void load();
    } catch {
      // 错误提示由拦截器统一弹出（唯一键冲突 409 提示走编辑）
    } finally {
      setSaving(false);
    }
  };

  const removeRecord = (record: EmploymentRecordItem) => {
    modal.confirm({
      title: `确认删除 ${record.graduationYear} 届 ${record.name}（${record.studentNo}）的记录？`,
      content: "删除后统计口径将立即变化。",
      okText: "删除",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deleteEmploymentRecord(record.id);
          message.success("已删除");
          void load();
        } catch {
          // 拦截器提示
        }
      },
    });
  };

  const handleConfirmImport = async () => {
    if (!report?.rows.length) return;
    setConfirming(true);
    try {
      const result = await confirmImport(
        `batch-${Date.now()}`,
        report.rows.map(({ row, industryMatched, industryRaw, collegeBackfilled, nameConflict, ...payload }) => {
          void row;
          void industryMatched;
          void industryRaw;
          void collegeBackfilled;
          void nameConflict;
          return payload;
        }),
      );
      message.success(`导入完成：新增 ${result.imported} 条，覆盖更新 ${result.overwritten} 条${result.failed ? `，失败 ${result.failed} 条` : ""}`);
      setImportOpen(false);
      setReport(null);
      setPage(1);
      void load();
    } catch {
      // 拦截器提示
    } finally {
      setConfirming(false);
    }
  };

  const columns = useMemo<ColumnsType<EmploymentRecordItem>>(
    () => [
      { title: "毕业年份", dataIndex: "graduationYear", width: 90 },
      { title: "学号", dataIndex: "studentNo", width: 130 },
      { title: "姓名", dataIndex: "name", width: 100 },
      { title: "学院", dataIndex: "college", width: 130, ellipsis: true },
      { title: "专业", dataIndex: "major", width: 160, ellipsis: true },
      {
        title: "学历/阶段",
        key: "degree",
        width: 110,
        render: (_, record) =>
          `${DEGREE_LABELS[record.degree] ?? record.degree}${record.trainingStage ? ` · ${TRAINING_STAGE_LABELS[record.trainingStage] ?? record.trainingStage}` : ""}`,
      },
      {
        title: "去向",
        dataIndex: "destinationType",
        width: 90,
        render: (type: string) => (
          <Tag color={type === "UNEMPLOYED" ? "orange" : "blue"}>{DESTINATION_LABELS[type] ?? type}</Tag>
        ),
      },
      {
        title: "单位/岗位",
        key: "employer",
        width: 200,
        ellipsis: true,
        render: (_, record) => (record.employer ? `${record.employer}${record.jobTitle ? ` · ${record.jobTitle}` : ""}` : "—"),
      },
      {
        title: "城市/行业",
        key: "city",
        width: 180,
        ellipsis: true,
        render: (_, record) => [record.city, record.industry].filter(Boolean).join(" · ") || "—",
      },
      {
        title: "来源/留痕",
        key: "trace",
        width: 170,
        render: (_, record) => (
          <Tooltip
            title={
              record.overwriteCount > 0
                ? `导入覆盖 ${record.overwriteCount} 次，最近 ${record.lastOverwriteAt?.slice(0, 10) ?? "—"}，操作人 ${record.lastUpdatedByName ?? "—"}`
                : `操作人 ${record.lastUpdatedByName ?? "—"}`
            }
          >
            <Space size={4}>
              <Tag color={record.source === "IMPORT" ? "geekblue" : "green"}>
                {record.source === "IMPORT" ? "批量导入" : "手工补录"}
              </Tag>
              {record.overwriteCount > 0 && <Text type="warning">覆盖×{record.overwriteCount}</Text>}
            </Space>
          </Tooltip>
        ),
      },
      {
        title: "操作",
        key: "actions",
        width: 130,
        render: (_, record) => (
          <Space size={4}>
            <Button size="small" icon={<EditOutlined />} onClick={() => openEditor(record)}>
              编辑
            </Button>
            <Button size="small" danger icon={<DeleteOutlined />} onClick={() => removeRecord(record)} />
          </Space>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card
        title="历届就业数据管理"
        extra={
          <Space>
            <Button icon={<DownloadOutlined />} onClick={() => window.open(fetchTemplateUrl("xls"))}>
              下载 Excel 模板
            </Button>
            <Button icon={<DownloadOutlined />} onClick={() => window.open(fetchTemplateUrl("csv"))}>
              下载 CSV 模板
            </Button>
            <Button
              type="primary"
              icon={<ImportOutlined />}
              onClick={() => {
                setReport(null);
                setImportOpen(true);
              }}
            >
              批量导入
            </Button>
            <Button icon={<PlusOutlined />} onClick={() => openEditor(null)}>
              手工补录
            </Button>
          </Space>
        }
      >
        <Space wrap style={{ marginBottom: 16 }}>
          <InputNumber
            placeholder="毕业年份"
            min={2000}
            max={2100}
            style={{ width: 120 }}
            value={filterYear ?? undefined}
            onChange={(v) => {
              setFilterYear(v ?? undefined);
              setPage(1);
            }}
          />
          <Input
            placeholder="学院"
            allowClear
            style={{ width: 140 }}
            value={filterCollege}
            onChange={(e) => {
              setFilterCollege(e.target.value);
              setPage(1);
            }}
          />
          <Input
            placeholder="专业"
            allowClear
            style={{ width: 160 }}
            value={filterMajor}
            onChange={(e) => {
              setFilterMajor(e.target.value);
              setPage(1);
            }}
          />
          <Select
            placeholder="去向类型"
            allowClear
            style={{ width: 130 }}
            options={DESTINATION_OPTIONS}
            value={filterDestination || undefined}
            onChange={(v) => {
              setFilterDestination(v);
              setPage(1);
            }}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
        </Space>

        <Table
          rowKey="id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={data.items}
          pagination={{
            total: data.total,
            current: page,
            pageSize,
            showSizeChanger: false,
            showTotal: (total) => `共 ${total} 条`,
            onChange: setPage,
          }}
        />
      </Card>

      {/* F11-02 导入预览报告（合法行确认后入库） */}
      <Modal
        title="批量导入（Excel/CSV）"
        open={importOpen}
        width={860}
        onCancel={() => setImportOpen(false)}
        footer={
          report ? (
            <Space>
              <Button onClick={() => setReport(null)}>重新选择文件</Button>
              <Button
                type="primary"
                disabled={!report.validCount}
                loading={confirming}
                onClick={() => void handleConfirmImport()}
              >
                确认入库（{report.validCount} 条合法行）
              </Button>
            </Space>
          ) : null
        }
      >
        {!report ? (
          <Upload.Dragger
            accept=".xlsx,.csv"
            maxCount={1}
            showUploadList={false}
            customRequest={async ({ file, onSuccess, onError }) => {
              setImporting(true);
              try {
                const result = await previewImport(file as File);
                setReport(result);
                onSuccess?.({});
              } catch (err) {
                onError?.(err as Error);
              } finally {
                setImporting(false);
              }
            }}
          >
            <p className="ant-upload-drag-icon"><ImportOutlined /></p>
            <p className="ant-upload-text">{importing ? "解析中…" : "点击或拖拽上传 .xlsx / .csv 文件"}</p>
            <p className="ant-upload-hint">
              校验通过前不落库：学号必填（唯一键「毕业年份+学号」）、行业按统一字典归一化、学院缺失按专业字典回填。
            </p>
          </Upload.Dragger>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, maxHeight: 480, overflow: "auto" }}>
            <Text>
              文件「{report.fileName}」共 {report.totalRows} 行：合法 {report.validCount} 行，错误 {report.errorCount} 行。
            </Text>
            {report.nameConflicts.length > 0 && (
              <Card size="small" style={{ borderColor: "#faad14" }}>
                <Text type="warning">学号重复但姓名不一致（覆盖更新前已人工确认入口，入库后留痕）：</Text>
                {report.nameConflicts.map((conflict) => (
                  <div key={conflict.row}>
                    第 {conflict.row} 行：{conflict.graduationYear} 届 {conflict.studentNo}，既有「{conflict.existingName}」→ 导入「{conflict.importName}」
                  </div>
                ))}
              </Card>
            )}
            {report.unknownIndustries.length > 0 && (
              <Card size="small">
                <Text type="warning">以下行业值不在统一行业字典中，已归入「其他」，可补充字典后重新导入：</Text>
                <div>{report.unknownIndustries.join("、")}</div>
              </Card>
            )}
            {report.backfilledColleges.length > 0 && (
              <Card size="small">
                <Text type="secondary">已按专业字典回填学院：</Text>
                {report.backfilledColleges.map((m) => (
                  <Tag key={m.major}>{`${m.major} → ${m.college}`}</Tag>
                ))}
              </Card>
            )}
            {report.errors.length > 0 && (
              <Card size="small" style={{ borderColor: "#ff4d4f" }}>
                <Text type="danger">行级错误（共 {report.errorCount} 条）：</Text>
                <div style={{ maxHeight: 160, overflow: "auto" }}>
                  {report.errors.map((error, index) => (
                    <div key={`${error.row}-${index}`}>
                      第 {error.row} 行 [{error.field}]：{error.message}
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        )}
      </Modal>

      {/* F11-03 手工补录 / F11-04 编辑 */}
      <Modal
        title={editing ? `编辑记录（${editing.studentNo}）` : "手工补录就业去向记录"}
        open={editorOpen}
        onCancel={() => setEditorOpen(false)}
        onOk={() => void saveRecord()}
        confirmLoading={saving}
        width={680}
        destroyOnClose
      >
        <Form form={form} layout="vertical" initialValues={{ graduationYear: 2025, degree: "BACHELOR", destinationType: "EMPLOYED" }}>
          <Row gutter={16}>
            <Col span={8}>
              <Form.Item name="graduationYear" label="毕业年份" rules={[{ required: true, message: "必填" }]}>
                <InputNumber min={2000} max={2100} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="studentNo" label="学号" rules={[{ required: true, message: "学号必填（唯一键）" }]}>
                <Input disabled={!!editing} maxLength={32} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="name" label="姓名" rules={[{ required: true, message: "必填" }]}>
                <Input maxLength={64} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="major" label="专业" rules={[{ required: true, message: "必填" }]}>
                <Input maxLength={120} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="college" label="学院（缺失时按专业字典回填）">
                <Input maxLength={120} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="degree" label="学历" rules={[{ required: true }]}>
                <Select options={DEGREE_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="trainingStage" label="培养阶段">
                <Select options={STAGE_OPTIONS} allowClear />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="destinationType" label="去向类型" rules={[{ required: true }]}>
                <Select options={DESTINATION_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="employer" label="就业单位">
                <Input maxLength={200} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="jobTitle" label="岗位名称">
                <Input maxLength={120} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="city" label="城市">
                <Input maxLength={64} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="industry" label="行业（统一行业字典）">
                <Input maxLength={100} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="orgNature" label="单位性质">
                <Select
                  allowClear
                  options={["国企", "民企", "外企", "公务员事业", "其他"].map((v) => ({ value: v, label: v }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="salaryMin" label="薪资下限（元/月，选填）">
                <InputNumber min={0} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="salaryMax" label="薪资上限（元/月，选填）">
                <InputNumber min={0} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>
    </div>
  );
}
