/**
 * AssignmentManager
 * Central repository and lifecycle manager for course assignments and hidden instructor rubrics.
 * Supports file uploads, due date scheduling, hidden grading rubrics, and real-time student dispatch.
 */

const fs = require('fs');
const path = require('path');

class AssignmentManager {
  constructor() {
    // In-memory assignment storage: id -> Assignment
    this.assignments = new Map();

    // Initialize with two default seed assignments for CS101
    this.seedDefaultAssignments();
  }

  /**
   * Initializes default course assignments for demonstration and teaching.
   */
  seedDefaultAssignments() {
    this.createAssignment({
      id: 'asg_math_la1',
      title: 'Assignment 1: Linear Algebra - Fields & Complex Numbers',
      courseId: 'CS101',
      dueDate: '2026-11-20T23:55',
      description: 'Theoretical mathematics assignment on algebraic fields and complex numbers.\n\nDeliverables: Submit solutions as a single PDF document named with student ID numbers (e.g., 2345678_7766112.pdf).\n\nProblems to solve:\n1. Proof of field properties for elements a, b, c, d in Field F (additive inverses, distributive laws, zero-divisor freedom).\n2. Verification of algebraic structures and field axioms for integers Z, rationals Q^2, and custom operations on R.\n3. Complex algebraic equations (z^3 - 10z^2 + 34z = 0, z^2 - (1-3i)z - 2i - 2 = 0) and proofs of multiplicative norm identity |z1*z2| = |z1|*|z2| and triangle inequality |z1+z2| <= |z1| + |z2|.\n4. Complex conjugates, quotients, and reciprocal identities.\n5. Rational arithmetic properties under absolute-value multiplication.\n6. Honors section: Field characteristic char(F) properties and root multiplicity.',
      fileName: 'linear_algebra_asg1.pdf',
      fileUrl: '/uploads/assignments/linear_algebra_asg1.pdf',
      fileSize: '417 KB',
      createdAt: 1000,
      rubric: 'Hidden Instructor Grading Rubric (Used by Socratic AI Tutor):\n- Format compliance: Submission MUST be a PDF document containing written mathematical proofs and derivations.\n- Question 1 & 2: Rigorous deductive proofs for field axioms (associativity, neutral elements, inverse elements, zero divisors).\n- Question 3 & 4: Exact complex roots with intermediate steps; algebraic proof of triangle inequality using complex conjugate properties (z * z_bar = |z|^2).\n- Question 5: Disproving or proving field axioms under absolute-value operation.\n- Question 6 (Honors): Definition of field characteristic, proof that char(F) is prime when finite, and roots of x^2 = 1.\n- Socratic Guidance: Flag missing problem sections, check for unverified assumptions in proofs, and question steps where students divide by zero or assert conclusions without justification.'
    });

    this.createAssignment({
      id: 'asg_cs_3d_proj',
      title: 'Assignment 2: 3D Volume Plane Projection Algorithm',
      courseId: 'CS101',
      dueDate: '2026-11-08T23:59',
      description: 'Design and implement an efficient algorithm to project a 3D raster volume matrix (M) onto an arbitrary 2D plane (p) defined by 3 points (isosceles triangle) or 4 points (isosceles trapezoid).\n\nDeliverables: GitHub repository submitted as a ZIP archive containing source code, documentation, and automated tests.\n\nRequirements:\n1. Volumetric Data Support: Ingest NRRD volumetric files (e.g. MRI scans).\n2. Projection Algorithm: Implement stepping interpolation along plane vectors v(a,b), v(a,c), and line step vector dp with nearest-neighbor voxel sampling.\n3. CLI Interface: Executable script matching: python Ex0.py file.nrrd file.csv file.mp4 (or compiled Java/C++ equivalent) generating an MP4 output video from CSV plane coordinates.\n4. Performance Benchmark: Must achieve at least 30 FPS on a 500^3 volume (100+ FPS expected).\n5. Error Handling: Validate plane definitions against tolerance epsilon = 0.001. If invalid, output an Error Frame in the video.\n6. Documentation: Repository must include README.md (problem definition, architecture), SRS document, algorithm spec, testing strategy, and benchmark results.',
      fileName: 'ex1_3d_volume_projection_spec.pdf',
      fileUrl: '/uploads/assignments/ex1_3d_volume_projection_spec.pdf',
      fileSize: '1.1 MB',
      createdAt: 2000,
      rubric: 'Hidden Instructor Grading Rubric (Used by Socratic AI Tutor):\n- Format compliance: Submission MUST be a code repository (ZIP) containing source files (.py, .java, .cpp) and documentation (.md, .txt).\n- Architecture & Design: Clean separation between volumetric NRRD parser, projection math engine, and video/frame exporter.\n- CLI Argument Signature: Script must accept <file.nrrd> <file.csv> <file.mp4>.\n- Performance & Efficiency: Code must demonstrate sub-second or real-time (>30 FPS) slicing; reject nested O(N^4) naive volume traversals.\n- Error Handling: Verification of plane points with epsilon = 0.001; generation of black error frames for degenerate planes without crashing.\n- Documentation: README with problem statement, SRS requirements specification, and benchmark performance analysis.\n- Cleanliness: Immediate penalty if archive contains node_modules, build artifacts (.class, .pyc, .exe), or raw large video files.\n- Socratic Guidance: Direct students toward vector normalization, step size calibration, and edge-case validation without writing code for them.'
    });
  }

  /**
   * Retrieves list of assignments for a course.
   * Strips the hidden instructor rubric unless explicitly requested.
   *
   * @param {string} [courseId] - Optional course filter
   * @param {boolean} [includeRubric=false] - Whether to include hidden rubric
   * @returns {Array<Object>}
   */
  getAssignments(courseId = null, includeRubric = false) {
    const list = Array.from(this.assignments.values());
    const filtered = courseId ? list.filter(a => a.courseId === courseId) : list;

    // Sort chronologically by creation timestamp
    filtered.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    return filtered.map(a => this.sanitizeAssignment(a, includeRubric));
  }

  /**
   * Retrieves a single assignment by ID.
   *
   * @param {string} id - Assignment ID
   * @param {boolean} [includeRubric=false] - Whether to include hidden rubric
   * @returns {Object|null}
   */
  getAssignmentById(id, includeRubric = false) {
    const assignment = this.assignments.get(id);
    if (!assignment) return null;
    return this.sanitizeAssignment(assignment, includeRubric);
  }

  /**
   * Creates and stores a new course assignment.
   *
   * @param {Object} data - Assignment properties
   * @returns {Object} Created assignment
   */
  createAssignment(data) {
    if (!data.title) {
      throw new Error('Assignment title is required');
    }

    const id = data.id || `asg_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const assignment = {
      id,
      title: String(data.title).trim(),
      courseId: data.courseId || 'CS101',
      dueDate: data.dueDate || new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16),
      description: String(data.description || '').trim(),
      fileName: data.fileName || null,
      fileUrl: data.fileUrl || null,
      fileSize: data.fileSize || null,
      filePath: data.filePath || null,
      rubric: String(data.rubric || '').trim(),
      rubricFileName: data.rubricFileName || null,
      rubricFileUrl: data.rubricFileUrl || null,
      rubricFilePath: data.rubricFilePath || null,
      createdAt: data.createdAt || Date.now()
    };

    this.assignments.set(id, assignment);
    return assignment;
  }

  /**
   * Deletes an assignment by ID.
   *
   * @param {string} id - Assignment ID
   * @returns {boolean} True if deleted, false if not found
   */
  deleteAssignment(id) {
    const assignment = this.assignments.get(id);
    if (!assignment) return false;

    // Remove associated file if local
    if (assignment.filePath && fs.existsSync(assignment.filePath)) {
      try {
        fs.unlinkSync(assignment.filePath);
      } catch (err) {
        console.warn('[AssignmentManager] Failed to remove local file:', err.message);
      }
    }

    // Remove associated rubric file if local
    if (assignment.rubricFilePath && fs.existsSync(assignment.rubricFilePath)) {
      try {
        fs.unlinkSync(assignment.rubricFilePath);
      } catch (err) {
        console.warn('[AssignmentManager] Failed to remove rubric file:', err.message);
      }
    }

    return this.assignments.delete(id);
  }

  /**
   * Clears all assignments (optionally for a specific course).
   *
   * @param {string} [courseId]
   */
  clearAll(courseId = null) {
    if (courseId) {
      for (const [id, a] of this.assignments.entries()) {
        if (a.courseId === courseId) {
          this.assignments.delete(id);
        }
      }
    } else {
      this.assignments.clear();
    }
  }

  /**
   * Sanitizes assignment object, stripping hidden rubric if requested.
   *
   * @param {Object} assignment
   * @param {boolean} includeRubric
   * @returns {Object}
   */
  sanitizeAssignment(assignment, includeRubric) {
    const copy = { ...assignment };
    if (!includeRubric) {
      delete copy.rubric;
      delete copy.rubricFileName;
      delete copy.rubricFileUrl;
      delete copy.rubricFilePath;
    }
    return copy;
  }
}

module.exports = new AssignmentManager();

