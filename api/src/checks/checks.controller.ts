import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import multer from 'multer';
import { CheckDetail, CheckRecord, ChecksService } from './checks.service';

const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mp4', '.mov']);
const UPLOADS_DIRECTORY = resolve(__dirname, '..', '..', 'uploads');

function parsePositiveInt(rawValue: unknown, fieldName: string): number {
  if (typeof rawValue !== 'string' || !/^\d+$/.test(rawValue)) {
    throw new BadRequestException(`${fieldName} must be a positive integer.`);
  }

  const parsedValue = Number(rawValue);
  if (!Number.isSafeInteger(parsedValue) || parsedValue <= 0) {
    throw new BadRequestException(`${fieldName} must be a positive integer.`);
  }

  return parsedValue;
}

const videoStorage = multer.diskStorage({
  destination: (_request, _file, callback) => {
    mkdirSync(UPLOADS_DIRECTORY, { recursive: true });
    callback(null, UPLOADS_DIRECTORY);
  },
  filename: (_request, uploadedFile, callback) => {
    const extension = extname(uploadedFile.originalname).toLowerCase();
    callback(null, `${randomUUID()}${extension}`);
  },
});

const uploadSingleVideo = multer({
  storage: videoStorage,
  limits: { fileSize: MAX_VIDEO_BYTES },
  fileFilter: (_request, uploadedFile, callback) => {
    const extension = extname(uploadedFile.originalname).toLowerCase();
    if (!ALLOWED_VIDEO_EXTENSIONS.has(extension)) {
      callback(new BadRequestException('Only .mp4 and .mov files are supported.'));
      return;
    }
    callback(null, true);
  },
}).single('video');

function receiveVideoUpload(request: Request, response: Response): Promise<Express.Multer.File> {
  return new Promise((resolveUpload, rejectUpload) => {
    uploadSingleVideo(request, response, (uploadError: unknown) => {
      if (uploadError instanceof multer.MulterError) {
        if (uploadError.code === 'LIMIT_FILE_SIZE') {
          rejectUpload(new BadRequestException('Video file must be 25 MB or smaller.'));
          return;
        }
        if (uploadError.code === 'LIMIT_UNEXPECTED_FILE') {
          rejectUpload(new BadRequestException('Upload the video under form field "video".'));
          return;
        }
        rejectUpload(new BadRequestException(uploadError.message));
        return;
      }

      if (uploadError) {
        rejectUpload(uploadError);
        return;
      }

      if (!request.file) {
        rejectUpload(new BadRequestException('A .mp4 or .mov file is required in field "video".'));
        return;
      }

      resolveUpload(request.file);
    });
  });
}

@Controller('checks')
export class ChecksController {
  constructor(private readonly checksService: ChecksService) {}

  @Post()
  async createCheck(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CheckDetail> {
    const uploadedVideo = await receiveVideoUpload(request, response);
    const tempVideoPath = uploadedVideo.path;

    try {
      const clientId = parsePositiveInt(request.body?.clientId, 'clientId');
      const doesClientExist = await this.checksService.clientExists(clientId);
      if (!doesClientExist) {
        throw new NotFoundException(`Client ${clientId} not found.`);
      }

      return await this.checksService.runAndSaveCheck(
        clientId,
        uploadedVideo.originalname,
        tempVideoPath,
      );
    } finally {
      await rm(tempVideoPath, { force: true });
    }
  }

  @Get()
  async listChecks(@Query('clientId') rawClientId?: string): Promise<CheckRecord[]> {
    if (rawClientId === undefined) {
      return this.checksService.listChecks();
    }

    const clientId = parsePositiveInt(rawClientId, 'clientId');
    return this.checksService.listChecks(clientId);
  }

  @Get(':id')
  async getCheckById(@Param('id') rawCheckId: string): Promise<CheckDetail> {
    const checkId = parsePositiveInt(rawCheckId, 'Check id');
    const checkRecord = await this.checksService.getCheckById(checkId);
    if (!checkRecord) {
      throw new NotFoundException(`Check ${checkId} not found.`);
    }

    return checkRecord;
  }
}
