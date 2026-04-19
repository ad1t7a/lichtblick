// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Bitstream } from "./Bitstream";

/**
 * Parses an AV1 Sequence Header OBU payload (the raw bytes after the OBU header and size field
 * have been stripped) and extracts the fields required to construct a WebCodecs VideoDecoderConfig.
 *
 * Follows the AV1 Bitstream & Decoding Process Specification v1.0.0.
 */
export class SequenceHeader {
  public readonly seqProfile: number;
  /** seq_level_idx of operating point 0 */
  public readonly seqLevelIdx: number;
  /** seq_tier of operating point 0: 0 = Main, 1 = High */
  public readonly seqTier: number;
  public readonly maxFrameWidth: number;
  public readonly maxFrameHeight: number;
  /** Bit depth: 8, 10, or 12 */
  public readonly bitDepth: number;

  public constructor(data: Uint8Array) {
    const bs = new Bitstream(data);

    const seqProfile = bs.u(3); // seq_profile
    bs.u(1); // still_picture — not needed for decoder config
    const reducedStillPictureHeader = bs.u(1);

    let seqLevelIdx: number;
    let seqTier = 0;

    if (reducedStillPictureHeader === 1) {
      // Short path: no timing_info, no decoder_model_info, single operating point
      seqLevelIdx = bs.u(5);
    } else {
      let decoderModelInfoPresentFlag = false;
      let bufferDelayLengthMinus1 = 0;

      const timingInfoPresentFlag = bs.u(1);
      if (timingInfoPresentFlag === 1) {
        // timing_info()
        bs.u(32); // num_units_in_display_tick
        bs.u(32); // time_scale
        if (bs.u(1) === 1) {
          // equal_picture_interval
          bs.uvlc(); // num_ticks_per_picture_minus_1
        }
        decoderModelInfoPresentFlag = bs.u(1) === 1;
        if (decoderModelInfoPresentFlag) {
          // decoder_model_info()
          bufferDelayLengthMinus1 = bs.u(5);
          bs.u(32); // num_units_in_decoding_tick
          bs.u(5); // buffer_removal_time_length_minus_1
          bs.u(5); // frame_presentation_time_length_minus_1
        }
      }

      const initialDisplayDelayPresentFlag = bs.u(1) === 1;
      const operatingPointsCntMinus1 = bs.u(5);

      seqLevelIdx = 0;
      for (let i = 0; i <= operatingPointsCntMinus1; i++) {
        bs.u(12); // operating_point_idc[i]
        const lvl = bs.u(5);
        let tier = 0;
        if (lvl > 7) {
          tier = bs.u(1); // seq_tier[i]
        }
        if (i === 0) {
          seqLevelIdx = lvl;
          seqTier = tier;
        }
        if (decoderModelInfoPresentFlag) {
          // operating_parameters_info()
          const n = bufferDelayLengthMinus1 + 1;
          bs.u(n); // decoder_buffer_delay[i]
          bs.u(n); // encoder_buffer_delay[i]
          bs.u(1); // low_delay_mode_flag[i]
        }
        if (initialDisplayDelayPresentFlag) {
          if (bs.u(1) === 1) {
            // initial_display_delay_present_for_this_op[i]
            bs.u(4); // initial_display_delay_minus_1[i]
          }
        }
      }
    }

    // frame_width_bits_minus_1 and frame_height_bits_minus_1 determine how many bits
    // encode max_frame_width_minus_1 and max_frame_height_minus_1.
    const nWidthBits = bs.u(4) + 1; // frame_width_bits_minus_1
    const nHeightBits = bs.u(4) + 1; // frame_height_bits_minus_1
    const maxFrameWidth = bs.u(nWidthBits) + 1; // max_frame_width_minus_1
    const maxFrameHeight = bs.u(nHeightBits) + 1; // max_frame_height_minus_1

    if (reducedStillPictureHeader === 0) {
      if (bs.u(1) === 1) {
        // frame_id_numbers_present_flag
        bs.u(4); // delta_frame_id_length_minus_2
        bs.u(3); // additional_frame_id_length_minus_1
      }
    }

    bs.u(1); // use_128x128_superblock
    bs.u(1); // enable_filter_intra
    bs.u(1); // enable_intra_edge_filter

    if (reducedStillPictureHeader === 0) {
      bs.u(1); // enable_interintra_compound
      bs.u(1); // enable_masked_compound
      bs.u(1); // enable_warped_motion
      bs.u(1); // enable_dual_filter
      const enableOrderHint = bs.u(1);
      if (enableOrderHint === 1) {
        bs.u(1); // enable_jnt_comp
        bs.u(1); // enable_ref_frame_mvs
      }
      const seqChooseScreenContentTools = bs.u(1);
      const seqForceScreenContentTools =
        seqChooseScreenContentTools === 1 ? 2 : bs.u(1);
      if (seqForceScreenContentTools > 0) {
        if (bs.u(1) === 0) {
          // seq_choose_integer_mv = 0 → explicit value follows
          bs.u(1); // seq_force_integer_mv
        }
      }
      if (enableOrderHint === 1) {
        bs.u(3); // order_hint_bits_minus_1
      }
    }

    bs.u(1); // enable_superres
    bs.u(1); // enable_cdef
    bs.u(1); // enable_restoration

    // color_config() — read only the bit depth fields
    const highBitdepth = bs.u(1);
    let bitDepth: number;
    if (seqProfile === 2) {
      if (highBitdepth === 1) {
        const twelveBit = bs.u(1);
        bitDepth = twelveBit === 1 ? 12 : 10;
      } else {
        bitDepth = 8;
      }
    } else {
      // Profiles 0 (Main) and 1 (High): 8- or 10-bit per AV1 spec §5.5.2
      bitDepth = highBitdepth === 1 ? 10 : 8;
    }

    this.seqProfile = seqProfile;
    this.seqLevelIdx = seqLevelIdx;
    this.seqTier = seqTier;
    this.maxFrameWidth = maxFrameWidth;
    this.maxFrameHeight = maxFrameHeight;
    this.bitDepth = bitDepth;
  }

  /**
   * Returns the WebCodecs codec string in the form "av01.P.LLT.DD",
   * e.g. "av01.0.04M.08" for Main profile, level 3.0, Main tier, 8-bit.
   */
  public MIME(): string {
    const level = this.seqLevelIdx.toString().padStart(2, "0");
    const tier = this.seqTier === 0 ? "M" : "H";
    const bitDepth = this.bitDepth.toString().padStart(2, "0");
    return `av01.${this.seqProfile}.${level}${tier}.${bitDepth}`;
  }
}
