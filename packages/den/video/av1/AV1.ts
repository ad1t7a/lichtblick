// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { SequenceHeader } from "./SequenceHeader";

export enum AV1ObuType {
  SEQUENCE_HEADER = 1,
  TEMPORAL_DELIMITER = 2,
  FRAME_HEADER = 3,
  TILE_GROUP = 4,
  METADATA = 5,
  FRAME = 6,
  REDUNDANT_FRAME_HEADER = 7,
  TILE_LIST = 8,
  PADDING = 15,
}

// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AV1 {
  /**
   * Decode a single LEB128 (unsigned variable-length) integer from `data` starting at `offset`.
   * Returns [value, bytesConsumed].
   *
   * Used to parse OBU size fields in AV1 temporal units.
   */
  public static DecodeLEB128(data: Uint8Array, offset: number): [number, number] {
    let value = 0;
    let bytesRead = 0;
    for (let i = 0; i < 8; i++) {
      if (offset + i >= data.length) {
        throw new Error("LEB128: unexpected end of data");
      }
      const byte = data[offset + i]!;
      value |= (byte & 0x7f) << (i * 7);
      bytesRead++;
      if ((byte & 0x80) === 0) {
        break;
      }
    }
    return [value >>> 0, bytesRead];
  }

  /**
   * Iterate over the OBUs in `data` (a raw AV1 temporal unit) and return the payload
   * (i.e. the bytes after the OBU header and size field) of the first OBU matching `type`.
   * Returns `undefined` if no matching OBU is found.
   *
   * Each OBU starts with a 1-byte header:
   *   Bit 7: forbidden_zero_bit
   *   Bits 6–3: obu_type (4 bits)
   *   Bit 2: obu_extension_flag
   *   Bit 1: obu_has_size_field
   *   Bit 0: reserved
   */
  public static GetFirstOBUOfType(data: Uint8Array, type: AV1ObuType): Uint8Array | undefined {
    let offset = 0;
    while (offset < data.length) {
      const headerByte = data[offset++]!;
      const obuType = (headerByte >> 3) & 0x0f;
      const hasExtension = (headerByte >> 2) & 0x01;
      const hasSizeField = (headerByte >> 1) & 0x01;

      if (hasExtension === 1) {
        offset++; // skip obu_extension_header byte
      }

      let payloadSize: number;
      if (hasSizeField === 1) {
        const [size, bytesRead] = AV1.DecodeLEB128(data, offset);
        offset += bytesRead;
        payloadSize = size;
      } else {
        // No size field: OBU extends to the end of the data buffer
        payloadSize = data.length - offset;
      }

      if (obuType === type) {
        return data.subarray(offset, offset + payloadSize);
      }

      offset += payloadSize;
    }
    return undefined;
  }

  /**
   * Returns true if `data` is an AV1 keyframe (random access point).
   *
   * AV1 encoders include an OBU_SEQUENCE_HEADER in the temporal unit only at keyframes /
   * random access points. Non-keyframes (inter frames) do not carry a Sequence Header,
   * mirroring how H.264 includes an SPS only before IDR frames.
   */
  public static IsKeyframe(data: Uint8Array): boolean {
    return AV1.GetFirstOBUOfType(data, AV1ObuType.SEQUENCE_HEADER) != undefined;
  }

  /**
   * Parse the OBU_SEQUENCE_HEADER embedded in `data` and return a WebCodecs VideoDecoderConfig,
   * or `undefined` if no Sequence Header OBU is found or the header cannot be parsed.
   */
  public static ParseDecoderConfig(data: Uint8Array): VideoDecoderConfig | undefined {
    const seqHeaderData = AV1.GetFirstOBUOfType(data, AV1ObuType.SEQUENCE_HEADER);
    if (seqHeaderData == undefined) {
      return undefined;
    }

    try {
      const seqHeader = new SequenceHeader(seqHeaderData);
      return {
        codec: seqHeader.MIME(),
        codedWidth: seqHeader.maxFrameWidth,
        codedHeight: seqHeader.maxFrameHeight,
      };
    } catch {
      return undefined;
    }
  }
}
