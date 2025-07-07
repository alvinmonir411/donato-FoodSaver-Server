const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { ObjectId } = require("mongodb");
const admin = require("firebase-admin");
const { MongoClient, ServerApiVersion } = require("mongodb");
const Stripe = require("stripe");

dotenv.config();

// Initialize app
const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());
// stripe Payment
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
app.post("/create-payment-intent", async (req, res) => {
  const { amount } = req.body;

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      amount: amount * 100, // Stripe uses cents
      currency: "usd",
      payment_method_types: ["card"],
    });

    res.send({
      clientSecret: paymentIntent.client_secret,
    });
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});
// Verify the token using Firebase Admin SDK\
const decoded = Buffer.from(
  process.env.VITE_FIREBASE_Service_KEY,
  "base64"
).toString("utf8");
const serviceAccount = JSON.parse(decoded);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});
const verifyFirebaseToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Unauthorized: No token provided" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decodedToken = await admin.auth().verifyIdToken(token);
    req.user = decodedToken;

    next();
  } catch (error) {
    console.error("Token verification failed:", error);
    return res.status(401).json({ message: "Unauthorized: Invalid token" });
  }
};

// Test route
app.get("/", (req, res) => {
  res.send("AssignMent 12 Server is running!");
});

const uri = process.env.VITE_URI;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
    serverSelectionTimeoutMS: 10000,
  },
});

async function run() {
  try {
    await client.connect();
    const userCollection = client.db("ZapshipDb").collection("User");
    const charityRequestsCollection = client
      .db("ZapshipDb")
      .collection("charityRoleRequests");
    // get user role
    app.get("/users/role/:email", verifyFirebaseToken, async (req, res) => {
      const email = req.params.email;
      try {
        const user = await userCollection.findOne({ email });
        if (!user) return res.status(404).json({ message: "User not found" });
        res.json({ role: user.role });
      } catch (err) {
        console.error("Role fetch error:", err);
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // For Admin Check
    const verifyAdmin = async (req, res, next) => {
      try {
        const userEmail = req.user.email;
        const user = await userCollection.findOne({ email: userEmail });

        if (user?.role !== "admin") {
          return res
            .status(403)
            .json({ message: "Access denied: Admins only" });
        }
        next();
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    };

    app.post("/user", async (req, res) => {
      const newUser = req.body;

      try {
        const existing = await userCollection.findOne({ email: newUser.email });
        if (existing)
          return res.status(409).send({ message: "User already exists" });

        const result = await userCollection.insertOne(newUser);
        return res.status(201).send(result);
      } catch (err) {
        console.error(err);
        res.status(500).send({ message: "Server error" });
      }
    });
    // thss is for Only Admin ROute
    app.get("/allUsers", verifyFirebaseToken, verifyAdmin, async (req, res) => {
      const result = await userCollection.find().toArray();
      res.send(result);
    });
    // 🚀 Promote to Admin
    app.patch(
      "/users/makeAdmin/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const id = req.params.id;

        try {
          // Find the user to promote
          const userToPromote = await userCollection.findOne({
            _id: new ObjectId(id),
          });

          if (!userToPromote) {
            return res.status(404).json({ message: "User not found" });
          }

          if (userToPromote.email === "alvinmonir411@gmail.com") {
            return res
              .status(403)
              .json({ message: "Cannot change main admin role" });
          }

          // Update role to admin
          const result = await userCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { role: "admin" } }
          );

          res.json({ message: "User promoted to admin" });
        } catch (error) {
          console.error("Error promoting user:", error);
          res.status(500).json({ message: "Server error" });
        }
      }
    );

    // ❌ Delete a User
    app.delete(
      "/users/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const targetUserId = req.params.id;
        const requesterEmail = req.user.email;

        try {
          const targetUser = await userCollection.findOne({
            _id: new ObjectId(targetUserId),
          });

          if (!targetUser) {
            return res.status(404).json({ message: "User not found" });
          }

          // Prevent others from deleting the main admin
          if (
            targetUser.email === "alvinmonir411@gmail.com" &&
            requesterEmail !== "alvinmonir411@gmail.com"
          ) {
            return res
              .status(403)
              .json({ message: "You cannot delete the main admin." });
          }

          const result = await userCollection.deleteOne({
            _id: new ObjectId(targetUserId),
          });

          res.send(result);
        } catch (err) {
          console.error("Delete user failed:", err);
          res.status(500).send({ message: "Failed to delete user" });
        }
      }
    ); // GET all charity requests (for admin dashboard)
    app.get(
      "/charity_role_requests",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const result = await charityRequestsCollection.find().toArray();
          res.status(200).json(result);
        } catch (error) {
          res.status(500).json({ message: "Failed to load charity requests" });
        }
      }
    );

    // PATCH to approve or reject a request
    app.patch(
      "/charity_role_requests/:id",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const { id } = req.params;
        const { status } = req.body;

        try {
          const result = await charityRequestsCollection.updateOne(
            { _id: new ObjectId(id) },
            { $set: { requestStatus: status } }
          );

          // Optionally update the user's role in another collection
          if (status === "Approved") {
            await userCollection.updateOne(
              { email: req.body.email },
              { $set: { role: "charity" } },
              { upsert: true }
            );
          }

          res.json({ message: `Request ${status}`, result });
        } catch (err) {
          res.status(500).json({ message: "Failed to update request" });
        }
      }
    );

    // here is for User

    // ✅ Search user by email or name
    app.get(
      "/users/search",
      verifyFirebaseToken,
      verifyAdmin,
      async (req, res) => {
        const query = req.query.query;
        const user = await userCollection.findOne({
          $or: [{ email: query }, { name: { $regex: query, $options: "i" } }],
        });

        if (user) {
          res.send(user);
        } else {
          res.status(404).send({ message: "User not found" });
        }
      }
    );

    // ✅ Update user role
    app.patch("/users/update-role", async (req, res) => {
      const { email, role } = req.body;
      const result = await userCollection.updateOne(
        { email },
        { $set: { role } }
      );

      res.send(result);
    });

    app.get("/api/user/me", verifyFirebaseToken, async (req, res) => {
      const email = req.user.email; // Get email from Firebase token

      try {
        const user = await userCollection.findOne({ email });
        if (!user) {
          return res.status(404).json({ message: "User not found" });
        }

        // Send the user profile data (e.g., name, photoUrl)
        res.json({
          name: user.name,
          photoUrl: user.photoUrl,
        });
      } catch (error) {
        console.error("Error fetching user data", error);
        res.status(500).json({ message: "Internal server error" });
      }
    });

    // 2. Update User Profile Route (PUT /api/user/update)
    app.put("/api/user/update", verifyFirebaseToken, async (req, res) => {
      const { name, photoUrl } = req.body;
      const email = req.user.email; // Get email from Firebase token

      try {
        const updatedUser = await userCollection.updateOne(
          { email },
          { $set: { name, photoUrl } }
        );

        if (updatedUser.matchedCount === 0) {
          return res.status(404).json({ message: "User not found" });
        }

        res.json({ message: "Profile updated successfully" });
      } catch (error) {
        console.error("Error updating user profile", error);
        res.status(500).json({ message: "Internal server error" });
      }
    });
    // for delet users
    app.delete("/users/:email", async (req, res) => {
      const email = req.params.email;
      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }

      try {
        const user = await userCollection.findOne({ email });
        if (!user) {
          return res.status(404).json({ error: "User not found" });
        }

        const deleteResult = await userCollection.deleteOne({ email });
        if (deleteResult.deletedCount === 0) {
          return res
            .status(500)
            .json({ error: "Failed to delete user from DB" });
        }

        res.json({ message: "User deleted successfully" });
      } catch (error) {
        console.error("Error deleting user:", error);
        res.status(500).json({ error: "Internal server error" });
      }
    });

    // for become cheryti
    app.post("/charity_role_requests", async (req, res) => {
      try {
        const {
          email,
          transactionId,
          amount,
          paymentStatus = "Paid",
          requestStatus = "Pending",
          createdAt,
        } = req.body;

        // Check if user already requested charity role
        const existingRequest = await charityRequestsCollection.findOne({
          email,
        });

        if (existingRequest) {
          return res.status(400).json({
            success: false,
            message:
              "You have already applied for the charity role. Please wait for approval.",
          });
        }

        const request = {
          email,
          transactionId,
          amount,
          paymentStatus,
          requestStatus,
          createdAt: createdAt ? new Date(createdAt) : new Date(),
        };

        const result = await charityRequestsCollection.insertOne(request);

        res.status(201).json({
          success: true,
          message: "Charity role request submitted successfully",
          insertedId: result.insertedId,
        });
      } catch (error) {
        console.error("Error submitting charity role request:", error);
        res.status(500).json({
          success: false,
          message: "Failed to submit charity role request",
        });
      }
    });
    // Check if user already applied
    app.get("/charity_role_requests/check/:email", async (req, res) => {
      try {
        const { email } = req.params;

        const existingRequest = await charityRequestsCollection.findOne({
          email,
          requestStatus: { $in: ["Pending", "Approved"] },
        });

        if (existingRequest) {
          return res.json({ applied: true });
        } else {
          return res.json({ applied: false });
        }
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      }
    });

    await client.db("admin").command({ ping: 1 });
    console.log(
      "Pinged your deployment. You successfully connected to MongoDB!"
    );
  } finally {
  }
}
run().catch(console.dir);

// Start server
app.listen(port, () => {
  console.log(`Server is listening on port ${port}`);
});
