import { Body, Controller, Get, HttpCode, Ip, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AuthUser } from '../../common/auth/auth-user';
import { Authenticated, CurrentUser, Public, Roles } from '../../common/auth/decorators';
import { ActivateDto, ChangePasswordDto, LoginDto, RefreshDto } from './auth.dto';
import { AuthService } from './auth.service';
import { LoginThrottlerGuard } from './login-throttler.guard';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @Public()
  @UseGuards(LoginThrottlerGuard) // limite les essais de mots de passe
  @HttpCode(200)
  login(@Body() dto: LoginDto, @Ip() ip: string) {
    return this.auth.login(dto, ip);
  }

  @Post('activate')
  @Public()
  @UseGuards(LoginThrottlerGuard)
  @HttpCode(204)
  activate(@Body() dto: ActivateDto, @Ip() ip: string) {
    return this.auth.activate(dto, ip);
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  /** Comptes du bureau. Un conducteur qui a perdu son mot de passe reçoit un nouveau code d'activation. */
  @Post('password')
  @Roles(Role.EXPLOITATION, Role.RH, Role.PARC, Role.COMPTA)
  @UseGuards(LoginThrottlerGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user, dto);
  }

  @Post('logout')
  @Authenticated()
  @ApiBearerAuth()
  @HttpCode(204)
  logout(@CurrentUser() user: AuthUser) {
    return this.auth.logout(user);
  }

  @Get('me')
  @Authenticated()
  @ApiBearerAuth()
  me(@CurrentUser() user: AuthUser) {
    return this.auth.profile(user.id);
  }
}
