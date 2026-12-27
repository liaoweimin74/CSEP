import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

/** F14-01 发送提问（追问/首问共用；新会话由 POST conversations 创建） */
export class SendMessageDto {
  @ApiProperty({ description: '自然语言提问', example: '推荐适合我的课程' })
  @IsString({ message: '提问内容必须为字符串' })
  @MinLength(1, { message: '提问内容不能为空' })
  @MaxLength(500, { message: '提问内容不能超过 500 字' })
  question!: string;}
