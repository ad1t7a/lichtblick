// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { AV1, AV1ObuType } from "./AV1";

// ---------------------------------------------------------------------------
// Helpers to build test OBUs
// ---------------------------------------------------------------------------

/**
 * Build a minimal OBU byte sequence:
 *   [header, size (LEB128), ...payload]
 *
 * Header byte: forbidden(0) | type(4 bits) | extension(0) | has_size(1) | reserved(0)
 */
function makeOBU(type: AV1ObuType, payload: Uint8Array): Uint8Array {
  const headerByte = (type << 3) | 0x02; // has_size_field = 1
  const size = payload.length;
  // LEB128 of size (single byte works for payload.length < 128)
  const out = new Uint8Array(2 + size);
  out[0] = headerByte;
  out[1] = size; // single-byte LEB128 (valid for size < 128)
  out.set(payload, 2);
  return out;
}

// ---------------------------------------------------------------------------
// Real AV1 Sequence Header OBU payload for a 640×480, profile 0, level 0,
// 8-bit, reduced_still_picture_header=1 stream.
//
// Bit layout (MSB-first within each byte):
//   bits  0-2  : seq_profile = 000 (profile 0)
//   bit   3    : still_picture = 0
//   bit   4    : reduced_still_picture_header = 1
//   bits  5-9  : seq_level_idx[0] = 00000 (level 0)
//   bits 10-13 : frame_width_bits_minus_1 = 1001 (9 → 10-bit width field)
//   bits 14-17 : frame_height_bits_minus_1 = 1000 (8 → 9-bit height field)
//   bits 18-27 : max_frame_width_minus_1 = 639 (1001111111 in 10 bits)
//   bits 28-36 : max_frame_height_minus_1 = 479 (111011111 in 9 bits)
//   bit  37    : use_128x128_superblock = 0
//   bit  38    : enable_filter_intra = 0
//   bit  39    : enable_intra_edge_filter = 0
//   bit  40    : enable_superres = 0
//   bit  41    : enable_cdef = 0
//   bit  42    : enable_restoration = 0
//   bit  43    : high_bitdepth = 0  → BitDepth = 8 for profile 0
//   bits 44-47 : padding = 0000
// ---------------------------------------------------------------------------
const SEQ_HEADER_640x480_PAYLOAD = new Uint8Array([0x08, 0x26, 0x27, 0xfe, 0xf8, 0x00]);

// Full temporal unit: just the single Sequence Header OBU
// OBU header: type=1 (SEQUENCE_HEADER), no ext, has_size=1 → 0x0A
// LEB128 size: 6 → 0x06
const TEMPORAL_UNIT_WITH_SEQ_HEADER = new Uint8Array([
  0x0a, 0x06, 0x08, 0x26, 0x27, 0xfe, 0xf8, 0x00,
]);

// A frame OBU with no Sequence Header (non-keyframe temporal unit)
// OBU_FRAME (type=6), has_size=1 → header = (6<<3)|0x02 = 0x32
const TEMPORAL_UNIT_WITHOUT_SEQ_HEADER = new Uint8Array([0x32, 0x01, 0x00]);

// ---------------------------------------------------------------------------

describe("AV1.DecodeLEB128", () => {
  it("single-byte value", () => {
    expect(AV1.DecodeLEB128(new Uint8Array([0x05]), 0)).toEqual([5, 1]);
    expect(AV1.DecodeLEB128(new Uint8Array([0x7f]), 0)).toEqual([127, 1]);
  });

  it("two-byte value (128)", () => {
    // 128 = 0x80 in LEB128 → [0x80, 0x01]
    expect(AV1.DecodeLEB128(new Uint8Array([0x80, 0x01]), 0)).toEqual([128, 2]);
  });

  it("two-byte value (300)", () => {
    // 300 = 0b100101100 → low 7 bits = 0b0101100 = 0x2C, high bits = 0b10 = 0x02
    // With continuation: [0xAC, 0x02]
    expect(AV1.DecodeLEB128(new Uint8Array([0xac, 0x02]), 0)).toEqual([300, 2]);
  });

  it("reads from non-zero offset", () => {
    const data = new Uint8Array([0x00, 0x06, 0xff]);
    expect(AV1.DecodeLEB128(data, 1)).toEqual([6, 1]);
  });

  it("throws on truncated data", () => {
    // MSB set (continuation) but no next byte
    expect(() => AV1.DecodeLEB128(new Uint8Array([0x80]), 0)).toThrow();
  });
});

describe("AV1.GetFirstOBUOfType", () => {
  it("finds OBU_SEQUENCE_HEADER", () => {
    const payload = AV1.GetFirstOBUOfType(TEMPORAL_UNIT_WITH_SEQ_HEADER, AV1ObuType.SEQUENCE_HEADER);
    expect(payload).not.toBeUndefined();
    expect(payload).toEqual(SEQ_HEADER_640x480_PAYLOAD);
  });

  it("returns undefined when OBU type is not present", () => {
    const payload = AV1.GetFirstOBUOfType(TEMPORAL_UNIT_WITHOUT_SEQ_HEADER, AV1ObuType.SEQUENCE_HEADER);
    expect(payload).toBeUndefined();
  });

  it("finds OBU in second position", () => {
    // temporal_delimiter (type=2) + sequence_header
    const td = makeOBU(AV1ObuType.TEMPORAL_DELIMITER, new Uint8Array(0));
    const sh = makeOBU(AV1ObuType.SEQUENCE_HEADER, SEQ_HEADER_640x480_PAYLOAD);
    const unit = new Uint8Array(td.length + sh.length);
    unit.set(td, 0);
    unit.set(sh, td.length);

    const payload = AV1.GetFirstOBUOfType(unit, AV1ObuType.SEQUENCE_HEADER);
    expect(payload).toEqual(SEQ_HEADER_640x480_PAYLOAD);
  });

  it("handles OBU without size field (last OBU in unit)", () => {
    // Header with has_size_field = 0: (SEQUENCE_HEADER<<3) | 0x00 = 0x08
    const headerByte = (AV1ObuType.SEQUENCE_HEADER << 3) | 0x00;
    const unit = new Uint8Array(1 + SEQ_HEADER_640x480_PAYLOAD.length);
    unit[0] = headerByte;
    unit.set(SEQ_HEADER_640x480_PAYLOAD, 1);

    const payload = AV1.GetFirstOBUOfType(unit, AV1ObuType.SEQUENCE_HEADER);
    expect(payload).toEqual(SEQ_HEADER_640x480_PAYLOAD);
  });

  it("returns undefined for empty data", () => {
    expect(AV1.GetFirstOBUOfType(new Uint8Array(0), AV1ObuType.SEQUENCE_HEADER)).toBeUndefined();
  });
});

describe("AV1.IsKeyframe", () => {
  it("returns true when OBU_SEQUENCE_HEADER is present", () => {
    expect(AV1.IsKeyframe(TEMPORAL_UNIT_WITH_SEQ_HEADER)).toBe(true);
  });

  it("returns false when OBU_SEQUENCE_HEADER is absent", () => {
    expect(AV1.IsKeyframe(TEMPORAL_UNIT_WITHOUT_SEQ_HEADER)).toBe(false);
  });

  it("returns false for empty data", () => {
    expect(AV1.IsKeyframe(new Uint8Array(0))).toBe(false);
  });
});

// Profile 0, level 0, 10-bit, 64×64, reduced_still_picture_header=1.
// Bit layout:
//   bits  0-2  : seq_profile = 000 (profile 0)
//   bit   3    : still_picture = 0
//   bit   4    : reduced_still_picture_header = 1
//   bits  5-9  : seq_level_idx[0] = 00000 (level 0)
//   bits 10-13 : frame_width_bits_minus_1 = 0101 (5 → 6-bit width field)
//   bits 14-17 : frame_height_bits_minus_1 = 0101 (5 → 6-bit height field)
//   bits 18-23 : max_frame_width_minus_1 = 63 (111111 → width=64)
//   bits 24-29 : max_frame_height_minus_1 = 63 (111111 → height=64)
//   bit  30    : use_128x128_superblock = 0
//   bit  31    : enable_filter_intra = 0
//   bit  32    : enable_intra_edge_filter = 0
//   bit  33    : enable_superres = 0
//   bit  34    : enable_cdef = 0
//   bit  35    : enable_restoration = 0
//   bit  36    : high_bitdepth = 1  → BitDepth = 10 for profile 0 (AV1 spec §5.5.2)
//   bits 37-39 : padding = 000
const TEMPORAL_UNIT_PROFILE0_10BIT_64x64 = new Uint8Array([
  0x0a, 0x05, 0x08, 0x15, 0x7f, 0xfc, 0x08,
]);

describe("AV1.ParseDecoderConfig", () => {
  it("parses a real 640×480 profile-0 Sequence Header", () => {
    const config = AV1.ParseDecoderConfig(TEMPORAL_UNIT_WITH_SEQ_HEADER);
    expect(config).toEqual({
      codec: "av01.0.00M.08",
      codedWidth: 640,
      codedHeight: 480,
    });
  });

  it("parses a profile-0 10-bit 64×64 Sequence Header", () => {
    const config = AV1.ParseDecoderConfig(TEMPORAL_UNIT_PROFILE0_10BIT_64x64);
    expect(config).toEqual({
      codec: "av01.0.00M.10",
      codedWidth: 64,
      codedHeight: 64,
    });
  });

  it("returns undefined when no Sequence Header OBU is present", () => {
    expect(AV1.ParseDecoderConfig(TEMPORAL_UNIT_WITHOUT_SEQ_HEADER)).toBeUndefined();
  });

  it("returns undefined for empty data", () => {
    expect(AV1.ParseDecoderConfig(new Uint8Array(0))).toBeUndefined();
  });

  it("returns undefined for malformed Sequence Header payload", () => {
    // Single byte is too short to parse any meaningful fields
    const unit = makeOBU(AV1ObuType.SEQUENCE_HEADER, new Uint8Array([0x00]));
    expect(AV1.ParseDecoderConfig(unit)).toBeUndefined();
  });
});
