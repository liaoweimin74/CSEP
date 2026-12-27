import { Injectable, InternalServerErrorException, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'minio';
import type { AppConfig } from '../config/app.config';

/**
 * MinIO 对象存储服务（本任务仅覆盖营业执照；附件简历等由后续任务复用）。
 * - 启动时确保 bucket 存在（不存在则创建，私有读写）；
 * - putObject 缓冲整个文件（营业执照 ≤5MB，无需分片）；
 * - 对象访问一律走服务端预签名 URL（需求 3.4：附件访问签名 URL）。
 */
@Injectable()
export class MinioStorageService implements OnModuleInit {
  private readonly client: Client;
  private readonly bucket: string;

  constructor(config: ConfigService<AppConfig>) {
    this.bucket = config.get<string>('minioBucket') ?? 'csep';
    this.client = new Client({
      endPoint: config.get<string>('minioEndpoint') ?? 'localhost',
      port: config.get<number>('minioPort') ?? 9000,
      useSSL: config.get<boolean>('minioUseSsl') ?? false,
      accessKey: config.get<string>('minioAccessKey') ?? '',
      secretKey: config.get<string>('minioSecretKey') ?? '',
    });
  }

  /** 应用启动时保证 bucket 存在；MinIO 不可用不阻断启动（仅记录，注册时再报错） */
  async onModuleInit(): Promise<void> {
    try {
      const exists = await this.client.bucketExists(this.bucket);
      if (!exists) {
        await this.client.makeBucket(this.bucket);
        console.log(`[minio] bucket ${this.bucket} 不存在，已自动创建`);
      }
    } catch (err) {
      console.warn(
        `[minio] 初始化时无法连接 MinIO（bucket=${this.bucket}）：`,
        (err as Error).message,
      );
    }
  }

  /** 上传 Buffer，失败抛 500（注册/改执照流程会回滚 DB 写入） */
  async putObject(objectKey: string, buffer: Buffer, mimeType: string): Promise<void> {
    try {
      await this.client.putObject(this.bucket, objectKey, buffer, buffer.length, {
        'Content-Type': mimeType,
      });
    } catch (err) {
      console.error(`[minio] putObject ${objectKey} 失败：`, (err as Error).message);
      throw new InternalServerErrorException('对象存储服务不可用，请稍后重试');
    }
  }

  /** 生成私有对象的临时访问 URL（营业执照/附件简历预览） */
  async presignedGetUrl(objectKey: string, expiresSeconds = 600): Promise<string> {
    try {
      return await this.client.presignedGetObject(this.bucket, objectKey, expiresSeconds);
    } catch (err) {
      console.error(`[minio] presignedGetObject ${objectKey} 失败：`, (err as Error).message);
      throw new InternalServerErrorException('生成文件访问链接失败，请稍后重试');
    }
  }

  /**
   * 生成带 Content-Disposition 的预签名 URL（附件简历下载：浏览器直接触发保存，
   * 文件名 RFC 5987 编码以支持中文）。
   */
  async presignedGetUrlWithDisposition(objectKey: string, fileName: string): Promise<string> {
    const encoded = encodeURIComponent(fileName);
    try {
      return await this.client.presignedGetObject(this.bucket, objectKey, 600, {
        'response-content-disposition':
          `attachment; filename*=UTF-8''${encoded}; ` +
          `filename="${fileName.replace(/[^\x20-\x7e]/g, '_')}"`,
      });
    } catch (err) {
      console.error(
        `[minio] presignedGetObject(disposition) ${objectKey} 失败：`,
        (err as Error).message,
      );
      throw new InternalServerErrorException('生成附件下载链接失败，请稍后重试');
    }
  }

  /** 删除对象（附件简历覆盖/删除时清理旧对象；失败不阻断主流程） */
  async removeObject(objectKey: string): Promise<void> {
    try {
      await this.client.removeObject(this.bucket, objectKey);
    } catch (err) {
      console.error(`[minio] removeObject ${objectKey} 失败：`, (err as Error).message);
      throw new InternalServerErrorException('删除对象存储文件失败，请稍后重试');
    }
  }

  /**
   * 对象是否存在（T15 投递附件绑定前校验：客户端回传 objectKey 必须来自
   * 本服务生成的上传结果；统计失败按不存在处理，由调用方给出可读错误）。
   */
  async objectExists(objectKey: string): Promise<boolean> {
    try {
      await this.client.statObject(this.bucket, objectKey);
      return true;
    } catch {
      return false;
    }
  }
}
