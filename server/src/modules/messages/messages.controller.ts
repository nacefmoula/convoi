import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsUUID } from 'class-validator';
import { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser, DriverOnly, Roles } from '../../common/auth/decorators';
import { PaginationDto } from '../../common/pagination.dto';
import { CreateMessageDto, ListMessagesDto } from './messages.dto';
import { MessagesService } from './messages.service';

export class ReceivedDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(200) @IsUUID(undefined, { each: true })
  ids: string[];
}

@ApiTags('messages')
@ApiBearerAuth()
@Roles(Role.EXPLOITATION)
@Controller()
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Post('messages')
  send(@Body() dto: CreateMessageDto, @CurrentUser() actor: AuthUser) {
    return this.messages.send(dto, actor);
  }

  @Get('messages')
  list(@Query() query: ListMessagesDto) {
    return this.messages.list(query);
  }

  @Get('messages/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.messages.get(id);
  }

  /** Consultable hors service, depuis tous les appareils du conducteur. */
  @Get('me/messages')
  @DriverOnly()
  mine(@Query() query: PaginationDto, @CurrentUser() user: AuthUser) {
    return this.messages.mine(user.driverId!, query);
  }

  @Post('me/messages/received')
  @DriverOnly()
  @HttpCode(204)
  received(@Body() { ids }: ReceivedDto, @CurrentUser() user: AuthUser) {
    return this.messages.received(ids, user);
  }

  @Post('me/messages/:id/read')
  @DriverOnly()
  @HttpCode(200)
  read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.messages.read(id, user);
  }
}
