import { useRef, useState } from "react";
import { App, Button, Card, Descriptions, Space, Upload } from "antd";
import { DownloadOutlined, EyeOutlined, InboxOutlined, DeleteOutlined } from "@ant-design/icons";
import type { UploadFile } from "antd";
import {
  formatFileSize,
  resumeApi,
  type ResumeAttachmentMeta,
} from "./resume.api";

/** F2-07：仅 PDF/DOC/DOCX，≤5MB */
const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
const MAX_SIZE = 5 * 1024 * 1024;

/**
 * Tab 7 附件简历（F2-07）：PDF/Word ≤5MB 上传 MinIO → 绑定元信息；
 * 支持在线预览（新标签页打开预签名 URL）与下载；可删除（附件为可选补充材料）。
 */
export function AttachmentTab({
  attachment,
  onChanged,
}: {
  attachment: ResumeAttachmentMeta | null;
  onChanged: (view: Awaited<ReturnType<typeof resumeApi.get>>["data"]) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [beforeUpload] = useState(() => true);
  const lastFile = useRef<UploadFile | null>(null);
  const { message } = App.useApp();

  const doUpload = async (file: File) => {
    if (!ALLOWED_MIME_TYPES.includes(file.type)) {
      message.error("仅支持 PDF / DOC / DOCX 格式");
      return;
    }
    if (file.size > MAX_SIZE) {
      message.error("附件简历不能超过 5MB");
      return;
    }
    setUploading(true);
    try {
      // 两段式：先上传 MinIO 拿对象 Key，再绑定到简历
      const uploaded = await resumeApi.uploadAttachment(file);
      const bound = await resumeApi.bindAttachment({
        objectKey: uploaded.data.objectKey,
        fileName: uploaded.data.fileName,
        mimeType: uploaded.data.mimeType,
        size: uploaded.data.size,
      });
      onChanged(bound.data);
      message.success("附件简历已上传");
    } catch {
      // 错误由拦截器统一提示
    } finally {
      setUploading(false);
    }
  };

  const openUrl = async (mode: "preview" | "download") => {
    try {
      const res = await resumeApi.attachmentUrl(mode);
      window.open(res.data.url, "_blank");
    } catch {
      // 错误由拦截器统一提示
    }
  };

  const remove = async () => {
    try {
      const res = await resumeApi.removeAttachment();
      onChanged(res.data);
      message.success("附件简历已删除");
    } catch {
      // 错误由拦截器统一提示
    }
  };

  return (
    <div>
      <Upload.Dragger
        accept=".pdf,.doc,.docx"
        maxCount={1}
        showUploadList={false}
        disabled={uploading}
        beforeUpload={() => beforeUpload}
        customRequest={({ file }) => {
          lastFile.current = null;
          void doUpload(file as File);
        }}
        style={{ marginBottom: 16 }}
      >
        <p className="ant-upload-drag-icon">
          <InboxOutlined />
        </p>
        <p className="ant-upload-text">{uploading ? "正在上传…" : "点击或拖拽文件到此处上传"}</p>
        <p className="ant-upload-hint">上传 PDF / Word 简历附件（不超过 5MB），作为结构化简历的补充</p>
      </Upload.Dragger>

      {attachment ? (
        <Card size="small" title="当前附件">
          <Descriptions column={2} size="small">
            <Descriptions.Item label="文件名">{attachment.fileName}</Descriptions.Item>
            <Descriptions.Item label="大小">{formatFileSize(attachment.size)}</Descriptions.Item>
            <Descriptions.Item label="上传时间">{attachment.uploadedAt.slice(0, 19).replace("T", " ")}</Descriptions.Item>
          </Descriptions>
          <Space style={{ marginTop: 12 }}>
            <Button icon={<EyeOutlined />} onClick={() => void openUrl("preview")}>
              在线预览
            </Button>
            <Button icon={<DownloadOutlined />} onClick={() => void openUrl("download")}>
              下载
            </Button>
            <Button danger icon={<DeleteOutlined />} onClick={() => void remove()}>
              删除附件
            </Button>
          </Space>
        </Card>
      ) : (
        <p style={{ color: "#64748b" }}>尚未上传附件简历（可选）。结构化字段始终参与匹配，附件仅作补充材料。</p>
      )}
    </div>
  );
}
