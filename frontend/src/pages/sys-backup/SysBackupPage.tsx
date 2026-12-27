import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Modal,
  Space,
  Table,
  Tag,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  CloudDownloadOutlined,
  CloudSyncOutlined,
  DatabaseOutlined,
  RollbackOutlined,
} from "@ant-design/icons";
import {
  BACKUP_STATUS_META,
  buildPolicyText,
  createBackup,
  downloadBackup,
  fetchBackups,
  formatBackupTime,
  formatSize,
  restoreBackup,
} from "../../api/backup";
import type { BackupItem, BackupListResult, RestoreResult } from "../../api/backup";

const { Text, Paragraph } = Typography;

/**
 * P52 备份恢复（系统管理员，F10-04 / #sys-backup）：
 * - 备份列表：时间、大小、状态、操作（下载/恢复）；
 * - 立即备份按钮；自动备份策略说明（每日定时，当天已有备份则跳过）；
 * - 恢复需二次确认（清空当前数据并重灌为所选备份，事务内执行、失败自动回滚）。
 */
export function SysBackupPage() {
  const [result, setResult] = useState<BackupListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupItem | null>(null);
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);

  const { message } = App.useApp();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setResult(await fetchBackups());
    } catch {
      // 拦截器提示
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async () => {
    setCreating(true);
    try {
      const item = await createBackup();
      message.success(`备份完成：${item.filename}（${formatSize(item.sizeBytes)}）`);
      void load();
    } catch {
      // 拦截器提示
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      const r = await restoreBackup(restoreTarget.filename);
      setRestoreResult(r);
      if (r.status === "SUCCESS") {
        message.success(`恢复完成：${r.tableCount} 表 / ${r.rowCount} 行（${(r.durationMs / 1000).toFixed(1)}s）`);
      }
      setRestoreTarget(null);
      void load();
    } catch {
      // 拦截器提示
    } finally {
      setRestoring(false);
    }
  };

  const columns = useMemo<ColumnsType<BackupItem>>(
    () => [
      { title: "备份文件", dataIndex: "filename", ellipsis: true },
      {
        title: "备份时间",
        dataIndex: "createdAt",
        width: 150,
        render: (v: string) => formatBackupTime(v),
      },
      {
        title: "大小",
        dataIndex: "sizeBytes",
        width: 100,
        render: (v: number) => formatSize(v),
      },
      {
        title: "状态",
        dataIndex: "status",
        width: 90,
        render: (s: BackupItem["status"]) => (
          <Tag color={BACKUP_STATUS_META[s]?.color}>{BACKUP_STATUS_META[s]?.label ?? s}</Tag>
        ),
      },
      {
        title: "内容概览",
        key: "overview",
        width: 160,
        render: (_, r) =>
          r.tableCount === null ? "—" : `${r.tableCount} 张表 / ${r.rowCount ?? 0} 行`,
      },
      {
        title: "操作",
        key: "actions",
        width: 170,
        render: (_, r) => (
          <Space size={4}>
            <Button
              size="small"
              icon={<CloudDownloadOutlined />}
              onClick={() =>
                void downloadBackup(r.filename).catch(() => {
                  // 拦截器提示
                })
              }
            >
              下载
            </Button>
            <Button
              size="small"
              danger
              disabled={r.status !== "AVAILABLE"}
              icon={<RollbackOutlined />}
              onClick={() => {
                setRestoreResult(null);
                setRestoreTarget(r);
              }}
            >
              恢复
            </Button>
          </Space>
        ),
      },
    ],
    [],
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Card
        title={
          <Space>
            <DatabaseOutlined />
            备份恢复
          </Space>
        }
        extra={
          <Button type="primary" icon={<CloudSyncOutlined />} loading={creating} onClick={() => void handleCreate()}>
            立即备份
          </Button>
        }
      >
        {result && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message={buildPolicyText(result.policy)}
          />
        )}
        <Table
          rowKey="filename"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={result?.items ?? []}
          pagination={false}
          locale={{ emptyText: <Empty description="暂无备份，点击右上角立即备份" /> }}
        />
        <Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
          <Text strong>恢复说明：</Text>
          恢复会先清空当前数据库全部业务数据，再按所选备份文件重灌（事务内执行，失败自动回滚、数据不变）；
          恢复前建议先「立即备份」留存现场。备份与恢复操作均写入审计日志（仅系统管理员可操作）。
        </Paragraph>
      </Card>

      {/* 恢复二次确认弹窗 */}
      <Modal
        title="确认恢复数据"
        open={!!restoreTarget}
        onCancel={() => setRestoreTarget(null)}
        onOk={() => void handleRestore()}
        confirmLoading={restoring}
        okText="确认恢复"
        okButtonProps={{ danger: true }}
      >
        {restoreTarget && (
          <Space direction="vertical" style={{ width: "100%" }} size={8}>
            <Paragraph>
              将使用备份 <Text strong>{restoreTarget.filename}</Text>
              （{formatBackupTime(restoreTarget.createdAt)}，{formatSize(restoreTarget.sizeBytes)}，
              {restoreTarget.tableCount ?? 0} 张表 / {restoreTarget.rowCount ?? 0} 行）覆盖当前数据库。
            </Paragraph>
            <Alert
              type="warning"
              showIcon
              message="恢复后当前未备份的数据将丢失，操作不可撤销；该操作会写入审计日志。"
            />
          </Space>
        )}
      </Modal>

      {/* 恢复失败结果弹窗（成功走 message 提示） */}
      <Modal
        title="恢复失败"
        open={!!restoreResult}
        onCancel={() => setRestoreResult(null)}
        footer={<Button type="primary" onClick={() => setRestoreResult(null)}>知道了</Button>}
      >
        {restoreResult && (
          <Paragraph type="danger">{restoreResult.message ?? "恢复失败，请检查备份文件与数据库状态。"}</Paragraph>
        )}
      </Modal>
    </div>
  );
}
