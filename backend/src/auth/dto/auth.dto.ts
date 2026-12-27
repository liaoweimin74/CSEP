import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ description: '学号 / 企业账号 / 工号', example: '2023123456' })
  @IsString()
  @IsNotEmpty({ message: '请输入登录账号' })
  @MaxLength(64)
  username!: string;

  @ApiProperty({ description: '登录密码', example: 'Passw0rd!' })
  @IsString()
  @IsNotEmpty({ message: '请输入密码' })
  @MaxLength(128)
  password!: string;
}

export class RefreshTokenDto {
  @ApiProperty({ description: '登录时返回的 refreshToken' })
  @IsString()
  @IsNotEmpty({ message: '缺少 refreshToken' })
  refreshToken!: string;
}

export class RequestPasswordResetDto {
  @ApiProperty({ description: '账号绑定的校内邮箱', example: 'zhangming@university.edu.cn' })
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(255)
  email!: string;
}

export class ConfirmPasswordResetDto {
  @ApiProperty({ description: '邮件重置链接中的一次性 token' })
  @IsString()
  @IsNotEmpty({ message: '缺少重置令牌' })
  @MaxLength(128)
  token!: string;

  @ApiProperty({ description: '新密码（至少 8 位，须同时包含字母和数字）', example: 'NewPass123' })
  @IsString()
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).{8,128}$/, {
    message: '新密码至少 8 位，且须同时包含字母和数字',
  })
  password!: string;
}
